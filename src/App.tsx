/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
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
  handleFirestoreError,
  OperationType,
} from './firebase';
import {
  AttendanceDailyRecord,
  BranchConfig,
  DailyReport,
  DEFAULT_VIET_BAC_BRANCHES,
  formatDateVN,
  formatNumberVN,
  getActualTotalStudents,
  getAvailableSoftwareStudentCount,
  getTodayISO,
  isAdminEmail,
} from './types';
import {
  fetchDailyAttendanceCached,
  getSavedAdminToken,
  syncAttendanceForBranches,
} from './services/attendanceApi';
import { ErrorBoundary } from './ErrorBoundary';
import { BranchReportForm } from './components/BranchReportForm';
import { ExecutiveReportView } from './components/ExecutiveReportView';
import { BranchDirectoryView } from './components/BranchManagementModal';
import { ReportHistoryView } from './components/ReportHistoryView';
import { AdminIntegrationSettings } from './components/AdminIntegrationSettings';
import {
  FileText,
  Send,
  History,
  Building2,
  Settings,
  ShieldCheck,
} from 'lucide-react';

type ActiveTab = 'executive' | 'submit' | 'history' | 'branches' | 'integration';

function MainWorkspace() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState<boolean>(false);
  const [isAdminSession, setIsAdminSession] = useState<boolean>(() =>
    Boolean(getSavedAdminToken())
  );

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

  // Automated attendance records for selectedDate keyed by branchCode
  const [attendanceByBranch, setAttendanceByBranch] = useState<
    Record<string, AttendanceDailyRecord>
  >({});
  const [isSyncingAll, setIsSyncingAll] = useState<boolean>(false);

  const selectedDateRef = useRef<string>(selectedDate);
  selectedDateRef.current = selectedDate;
  const branchesRef = useRef<BranchConfig[]>(branches);
  branchesRef.current = branches;
  const syncRequestIdRef = useRef<number>(0);
  const syncAbortControllerRef = useRef<AbortController | null>(null);

  const branchesLinkSignature = useMemo(
    () =>
      branches
        .filter((b) => b.isActive)
        .map((b) => `${b.branchCode}:${b.attendanceBranchId?.trim() || ''}`)
        .sort()
        .join('|'),
    [branches]
  );

  const isAdmin = isAdminSession || isAdminEmail(user?.email);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setAuthReady(true);
    });
    return unsubscribe;
  }, []);

  // Listen to custom branches (accessible without login)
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
            const def = mergedMap.get(item.branchCode);
            mergedMap.set(item.branchCode, {
              ...def,
              ...item,
              attendanceBranchId: item.attendanceBranchId || def?.attendanceBranchId,
              attendanceBranchName: item.attendanceBranchName || def?.attendanceBranchName,
            });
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

  // Immediately clear stale attendance records from previous date when selectedDate changes
  useEffect(() => {
    setAttendanceByBranch({});
    if (syncAbortControllerRef.current) {
      syncAbortControllerRef.current.abort();
      syncAbortControllerRef.current = null;
    }
    syncRequestIdRef.current += 1;
  }, [selectedDate]);

  // Prune records whose attendanceBranchId no longer matches current branch links
  useEffect(() => {
    const activeLinkMap = new Map<string, string>();
    for (const b of branchesRef.current) {
      if (b.isActive && b.attendanceBranchId?.trim()) {
        activeLinkMap.set(b.branchCode, b.attendanceBranchId.trim());
      }
    }
    setAttendanceByBranch((prev) => {
      let changed = false;
      const next: Record<string, AttendanceDailyRecord> = {};
      for (const [code, rec] of Object.entries(prev)) {
        const expectedId = activeLinkMap.get(code);
        if (
          expectedId &&
          rec.reportDate === selectedDateRef.current &&
          rec.attendanceBranchId?.trim() === expectedId
        ) {
          next[code] = rec;
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [branchesLinkSignature]);

  const handleMergeAttendanceRecords = useCallback(
    (newRecords: Record<string, AttendanceDailyRecord>) => {
      const currentDate = selectedDateRef.current;
      const branchLinkMap = new Map<string, string>();
      for (const b of branchesRef.current) {
        if (b.isActive && b.attendanceBranchId?.trim()) {
          branchLinkMap.set(b.branchCode, b.attendanceBranchId.trim());
        }
      }

      const validUpdates: Record<string, AttendanceDailyRecord> = {};
      for (const [code, rec] of Object.entries(newRecords || {})) {
        if (!rec) continue;
        const expectedBranchId = branchLinkMap.get(code);
        if (
          rec.reportDate === currentDate &&
          expectedBranchId &&
          rec.attendanceBranchId?.trim() === expectedBranchId
        ) {
          validUpdates[code] = rec;
        }
      }

      if (Object.keys(validUpdates).length > 0) {
        setAttendanceByBranch((prev) => ({
          ...prev,
          ...validUpdates,
        }));
      }
    },
    []
  );

  // Sync attendance for all linked branches on selectedDate using the Admin's saved server config
  const syncAllLinkedBranchesForDate = useCallback(
    async (forceRefresh = false) => {
      const targetDate = selectedDate;
      const currentBranches = branchesRef.current;
      const linkedBranches = currentBranches.filter(
        (b) => b.isActive && b.attendanceBranchId && b.attendanceBranchId.trim() !== ''
      );

      const branchIdMap = new Map<string, string>();
      for (const b of linkedBranches) {
        branchIdMap.set(b.branchCode, b.attendanceBranchId!.trim());
      }

      const filterValidRecords = (
        records?: Record<string, AttendanceDailyRecord> | null
      ): Record<string, AttendanceDailyRecord> => {
        const out: Record<string, AttendanceDailyRecord> = {};
        if (!records) return out;
        for (const [code, rec] of Object.entries(records)) {
          if (!rec) continue;
          const expectedBranchId = branchIdMap.get(code);
          if (
            rec.reportDate === targetDate &&
            expectedBranchId &&
            rec.attendanceBranchId?.trim() === expectedBranchId
          ) {
            out[code] = rec;
          }
        }
        return out;
      };

      if (syncAbortControllerRef.current) {
        syncAbortControllerRef.current.abort();
      }
      const controller = new AbortController();
      syncAbortControllerRef.current = controller;
      const reqId = ++syncRequestIdRef.current;

      const isStillCurrent = () =>
        !controller.signal.aborted &&
        reqId === syncRequestIdRef.current &&
        selectedDateRef.current === targetDate;

      try {
        const cached = await fetchDailyAttendanceCached(targetDate, controller.signal);
        if (!isStillCurrent()) return;
        if (cached.recordsByBranch) {
          const validCached = filterValidRecords(cached.recordsByBranch);
          setAttendanceByBranch((prev) => ({ ...prev, ...validCached }));
        }

        if (linkedBranches.length === 0) return;

        setIsSyncingAll(true);
        const res = await syncAttendanceForBranches({
          reportDate: targetDate,
          branches: linkedBranches,
          forceRefresh,
          requireBranchAuth: false,
          signal: controller.signal,
        });
        if (!isStillCurrent()) return;

        if (res.recordsByBranch || res.results) {
          setAttendanceByBranch((prev) => {
            const next = filterValidRecords(res.recordsByBranch);
            // Preserve partial valid records from previous state if backend omitted a branch without clearing it
            for (const [code, prevRec] of Object.entries(prev)) {
              const expectedBranchId = branchIdMap.get(code);
              if (
                !next[code] &&
                expectedBranchId &&
                prevRec.reportDate === targetDate &&
                prevRec.attendanceBranchId?.trim() === expectedBranchId
              ) {
                const branchResult = res.results?.find((r) => r.branchCode === code);
                if (!branchResult || (branchResult.status !== 'unlinked' && branchResult.record === null && prevRec.syncStatus !== 'error')) {
                  next[code] = prevRec;
                }
              }
            }
            for (const r of res.results || []) {
              const expectedBranchId = branchIdMap.get(r.branchCode);
              if (
                r.record &&
                r.record.reportDate === targetDate &&
                expectedBranchId &&
                r.record.attendanceBranchId?.trim() === expectedBranchId
              ) {
                next[r.branchCode] = r.record;
              }
            }
            return next;
          });
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        // Retain existing valid attendanceByBranch state for targetDate on transient error
      } finally {
        if (reqId === syncRequestIdRef.current) {
          setIsSyncingAll(false);
        }
      }
    },
    [selectedDate, branchesLinkSignature]
  );

  // Auto-sync when opening screen, when selectedDate changes, or when branch links change, plus every 60s
  useEffect(() => {
    if (!authReady) return;
    syncAllLinkedBranchesForDate(false);
    const timer = window.setInterval(() => {
      syncAllLinkedBranchesForDate(false);
    }, 60_000);
    return () => {
      window.clearInterval(timer);
      if (syncAbortControllerRef.current) {
        syncAbortControllerRef.current.abort();
        syncAbortControllerRef.current = null;
      }
    };
  }, [authReady, selectedDate, branchesLinkSignature, syncAllLinkedBranchesForDate]);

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

  const activeBranches = branches.filter((b) => b.isActive);
  const activeBranchesCount = activeBranches.length;
  const totalAttendingToday = reportsForDate.reduce((s, r) => s + r.attendingCount, 0);
  const totalAbsentToday = reportsForDate.reduce((s, r) => s + r.absentCount, 0);
  const totalActualToday = reportsForDate.reduce((s, r) => s + getActualTotalStudents(r), 0);

  let totalSoftwareToday = 0;
  let hasSoftwareDataToday = false;
  let totalSupplementaryToday = 0;
  let hasSupplementaryToday = false;
  let matchedSoftwareSumToday = 0;
  let matchedActualSumToday = 0;
  let hasMatchedPairToday = false;

  for (const b of activeBranches) {
    const live = attendanceByBranch[b.branchCode] || null;
    const rep = reportsForDate.find((r) => r.branchCode === b.branchCode) || null;
    const snapOrLive = rep?.attendanceSnapshot || live || null;

    const swCount = getAvailableSoftwareStudentCount(rep, live);
    if (swCount !== null) {
      hasSoftwareDataToday = true;
      totalSoftwareToday += swCount;
      if (rep) {
        hasMatchedPairToday = true;
        matchedSoftwareSumToday += swCount;
        matchedActualSumToday += getActualTotalStudents(rep);
      }
    }

    if (snapOrLive && typeof snapOrLive.supplementary === 'number') {
      hasSupplementaryToday = true;
      totalSupplementaryToday += snapOrLive.supplementary;
    }
  }

  const softwareDiffToday = hasMatchedPairToday
    ? matchedSoftwareSumToday - matchedActualSumToday
    : null;

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900 pb-20 md:pb-0">
      {/* Top Bar Contract: strictly 3 zones separated by gap-4 sm:gap-8 */}
      <header className="no-print bg-white border-b border-slate-200 px-3.5 sm:px-6 py-3 sm:py-4 flex items-center justify-between gap-3 sm:gap-8">
        {/* Zone 1: Single text element wordmark */}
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

        {/* Zone 2: Navigation links */}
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

        {/* Zone 3: 1 primary action (Direct reporting without requiring login) */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() =>
              setActiveTab(activeTab === 'submit' ? 'executive' : 'submit')
            }
            className="px-3 sm:px-4 py-2 text-xs font-semibold text-white bg-blue-900 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {activeTab === 'submit' ? 'Xem Báo cáo' : 'Gửi báo cáo'}
          </button>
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
            {/* Workspace KPI Summary Card */}
            <div className="no-print bg-white border border-slate-200 rounded-xl p-3.5 sm:px-5 sm:py-4 space-y-3">
              {/* Top row: Date & Separated Admin Integration Access */}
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

                {/* Separated Admin Integration Link */}
                <div className="flex items-center gap-2.5 text-xs">
                  <span className="text-slate-500 hidden sm:inline">
                    Người báo cáo cơ sở không cần đăng nhập
                  </span>
                  <span aria-hidden="true" className="text-slate-300 hidden sm:inline">
                    ·
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveTab('integration')}
                    className={`inline-flex items-center gap-1.5 font-medium cursor-pointer whitespace-nowrap shrink-0 px-2.5 py-1 rounded-md transition-colors ${
                      activeTab === 'integration'
                        ? 'bg-blue-900 text-white'
                        : isAdmin
                        ? 'bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                    title="Khu vực tách biệt dành riêng cho Admin cấu hình API điểm danh"
                  >
                    {isAdmin ? (
                      <ShieldCheck className="w-3.5 h-3.5" />
                    ) : (
                      <Settings className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {isAdmin ? 'Quản trị Tích hợp (Đang mở)' : 'Cài đặt tích hợp (Admin)'}
                    </span>
                  </button>
                </div>
              </div>

              {/* Bottom row: Responsive KPI Grid (5 cards) */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 sm:gap-3">
                <div className="bg-slate-50 border border-slate-200/70 rounded-lg px-3 py-2">
                  <div className="text-[11px] text-slate-500">Số phiếu đã gửi</div>
                  <div className="font-mono font-bold text-sm sm:text-base text-slate-900 mt-0.5">
                    {String(reportsForDate.length).padStart(2, '0')}/
                    {String(activeBranchesCount).padStart(2, '0')} cơ sở
                  </div>
                </div>

                <div className="bg-slate-50 border border-slate-200/70 rounded-lg px-3 py-2">
                  <div className="text-[11px] text-slate-500">HS đi học thực tế</div>
                  <div className="font-mono font-bold text-sm sm:text-base text-emerald-800 mt-0.5">
                    {formatNumberVN(totalAttendingToday)}
                  </div>
                </div>

                <div className="bg-slate-50 border border-slate-200/70 rounded-lg px-3 py-2">
                  <div className="text-[11px] text-slate-500">HS xin nghỉ thực tế</div>
                  <div className="font-mono font-bold text-sm sm:text-base text-amber-800 mt-0.5">
                    {formatNumberVN(totalAbsentToday)}
                  </div>
                </div>

                <div className="bg-blue-50/60 border border-blue-200/70 rounded-lg px-3 py-2">
                  <div className="text-[11px] text-blue-900">Học tăng cường (TC)</div>
                  <div className="font-mono font-bold text-sm sm:text-base text-blue-950 mt-0.5">
                    {hasSupplementaryToday ? formatNumberVN(totalSupplementaryToday) : '—'}
                  </div>
                </div>

                <div className="col-span-2 sm:col-span-1 bg-slate-50 border border-slate-200/70 rounded-lg px-3 py-2">
                  <div className="text-[11px] text-slate-500">Phần mềm / Thực tế</div>
                  <div className="font-mono font-bold text-sm sm:text-base text-slate-900 mt-0.5 truncate">
                    {hasSoftwareDataToday ? formatNumberVN(totalSoftwareToday) : '—'}/
                    {formatNumberVN(totalActualToday)}{' '}
                    {softwareDiffToday !== null && (
                      <span
                        className={`text-xs font-normal ${
                          softwareDiffToday === 0
                            ? 'text-emerald-700'
                            : softwareDiffToday > 0
                            ? 'text-blue-800'
                            : 'text-amber-800'
                        }`}
                      >
                        (
                        {softwareDiffToday === 0
                          ? 'Khớp'
                          : softwareDiffToday > 0
                          ? `+${softwareDiffToday}`
                          : softwareDiffToday}
                        )
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </div>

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
                attendanceByBranch={attendanceByBranch}
                isSyncingAll={isSyncingAll}
                onManualRefreshAttendance={() => syncAllLinkedBranchesForDate(true)}
                onSelectBranchToReport={handleSelectBranchToReport}
              />
            ) : activeTab === 'history' ? (
              <ReportHistoryView
                recentReports={recentReports}
                selectedDate={selectedDate}
                onSelectDateAndViewReport={handleSelectDateAndViewReport}
              />
            ) : activeTab === 'integration' ? (
              <AdminIntegrationSettings
                user={user}
                isAdminSession={isAdminSession}
                onAdminSessionChange={setIsAdminSession}
                onConfigUpdated={() => syncAllLinkedBranchesForDate(true)}
                onNavigateToBranches={() => setActiveTab('branches')}
              />
            ) : activeTab === 'submit' ? (
              <BranchReportForm
                user={user}
                selectedDate={selectedDate}
                onDateChange={setSelectedDate}
                branches={branches}
                reportsForDate={reportsForDate}
                recentReports={recentReports}
                attendanceByBranch={attendanceByBranch}
                onAttendanceUpdated={handleMergeAttendanceRecords}
                preselectedBranchCode={preselectedBranchCode}
              />
            ) : (
              <BranchDirectoryView
                user={user}
                isAdminSession={isAdminSession}
                branches={branches}
                onOpenAdminLogin={() => setActiveTab('integration')}
              />
            )}
          </div>
        )}
      </main>

      {/* Fixed Mobile Bottom Navigation Bar */}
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
          Hệ thống giáo dục Chất lượng cao Việt Bắc · Cổng Báo cáo & Đối soát Điểm danh Cơ sở
        </div>
        <div>
          Tự động đồng bộ dữ liệu điểm danh và tổng hợp báo cáo trình Ban Giám Đốc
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
