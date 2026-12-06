import React, { useState, useEffect } from 'react';
import { User } from 'firebase/auth';
import { doc, setDoc, serverTimestamp } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  BranchConfig,
  DailyReport,
  formatDateVN,
  formatNumberVN,
  getActualTotalStudents,
  getSoftwareStudentCount,
  getTodayISO,
} from '../types';
import { Check, FileEdit, Send, AlertCircle } from 'lucide-react';

interface BranchReportFormProps {
  user: User;
  selectedDate: string;
  onDateChange: (date: string) => void;
  branches: BranchConfig[];
  reportsForDate: DailyReport[];
  preselectedBranchCode?: string;
  onSuccessSubmit?: () => void;
}

export const BranchReportForm: React.FC<BranchReportFormProps> = ({
  user,
  selectedDate,
  onDateChange,
  branches,
  reportsForDate,
  preselectedBranchCode,
  onSuccessSubmit,
}) => {
  const activeBranches = branches.filter((b) => b.isActive);
  const [branchCode, setBranchCode] = useState<string>(
    preselectedBranchCode || (activeBranches[0]?.branchCode ?? 'lam-thao')
  );
  const [attendingCount, setAttendingCount] = useState<string>('');
  const [absentCount, setAbsentCount] = useState<string>('');
  const [softwareStudentCount, setSoftwareStudentCount] = useState<string>('');
  const [softwareDeploymentNotes, setSoftwareDeploymentNotes] = useState<string>(
    'Đã cập nhật đầy đủ sĩ số và điểm danh học sinh trên phần mềm.'
  );
  const [generalNotes, setGeneralNotes] = useState<string>('Không phát sinh theo phiếu báo cáo.');
  const [teacherWorkNotes, setTeacherWorkNotes] = useState<string>(
    'Không phát sinh về tình hình giáo viên hoặc công việc trong ngày.'
  );
  const [issuesAndProposals, setIssuesAndProposals] = useState<string>(
    'Không có khó khăn hoặc đề xuất mới cần xử lý.'
  );
  const [hasUrgentIssue, setHasUrgentIssue] = useState<boolean>(false);
  const [authorName, setAuthorName] = useState<string>(user.displayName || 'Quản lý cơ sở');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [feedbackMsg, setFeedbackMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (preselectedBranchCode) {
      setBranchCode(preselectedBranchCode);
    }
  }, [preselectedBranchCode]);

  const existingReport = reportsForDate.find((r) => r.branchCode === branchCode);

  useEffect(() => {
    if (existingReport) {
      const actualTotal = getActualTotalStudents(existingReport);
      const swCount = getSoftwareStudentCount(existingReport);
      setAttendingCount(String(existingReport.attendingCount));
      setAbsentCount(String(existingReport.absentCount));
      setSoftwareStudentCount(String(swCount));
      setSoftwareDeploymentNotes(
        existingReport.softwareDeploymentNotes ||
          (swCount === actualTotal
            ? 'Đã cập nhật đầy đủ sĩ số và điểm danh học sinh trên phần mềm.'
            : 'Đang rà soát và đồng bộ bổ sung sĩ số học sinh lên phần mềm.')
      );
      setGeneralNotes(existingReport.generalNotes);
      setTeacherWorkNotes(existingReport.teacherWorkNotes);
      setIssuesAndProposals(existingReport.issuesAndProposals);
      setHasUrgentIssue(existingReport.hasUrgentIssue);
      setAuthorName(existingReport.authorName || user.displayName || 'Quản lý cơ sở');
    } else {
      const selectedBranchObj = branches.find((b) => b.branchCode === branchCode);
      setAttendingCount('');
      setAbsentCount('0');
      setSoftwareStudentCount('');
      setSoftwareDeploymentNotes('Đã cập nhật đầy đủ sĩ số và điểm danh học sinh trên phần mềm.');
      setGeneralNotes('Không phát sinh theo phiếu báo cáo.');
      setTeacherWorkNotes('Không phát sinh về tình hình giáo viên hoặc công việc trong ngày.');
      setIssuesAndProposals('Không có khó khăn hoặc đề xuất mới cần xử lý.');
      setHasUrgentIssue(false);
      setAuthorName(
        user.displayName || selectedBranchObj?.managerName || 'Quản lý cơ sở'
      );
    }
    setFeedbackMsg(null);
  }, [branchCode, selectedDate, existingReport?.id]);

  const parsedAttendingPreview = parseInt(attendingCount, 10) || 0;
  const parsedAbsentPreview = parseInt(absentCount, 10) || 0;
  const totalActualStudentsPreview = parsedAttendingPreview + parsedAbsentPreview;
  const parsedSoftwarePreview =
    softwareStudentCount.trim() === ''
      ? totalActualStudentsPreview
      : parseInt(softwareStudentCount, 10) || 0;
  const diffSoftwareVsActual = parsedSoftwarePreview - totalActualStudentsPreview;

  const handleSyncSoftwareWithActual = () => {
    setSoftwareStudentCount(String(totalActualStudentsPreview));
    setSoftwareDeploymentNotes('Đã đồng bộ 100% sĩ số thực tế lên phần mềm.');
  };

  const handleQuickPreset = (preset: 'normal' | 'software-pending' | 'has-issue') => {
    if (preset === 'normal') {
      setGeneralNotes('Không phát sinh theo phiếu báo cáo.');
      setTeacherWorkNotes('Không phát sinh về tình hình giáo viên hoặc công việc trong ngày.');
      setSoftwareDeploymentNotes('Đã cập nhật đầy đủ sĩ số và điểm danh học sinh trên phần mềm.');
      setIssuesAndProposals('Không có khó khăn hoặc đề xuất mới cần xử lý.');
      setHasUrgentIssue(false);
    } else if (preset === 'software-pending') {
      setSoftwareDeploymentNotes(
        'Đang cập nhật bổ sung hồ sơ học sinh mới phát sinh trong ngày lên phần mềm.'
      );
    } else if (preset === 'has-issue') {
      setHasUrgentIssue(true);
      if (
        issuesAndProposals === 'Không có khó khăn hoặc đề xuất mới cần xử lý.' ||
        issuesAndProposals.includes('Tạm thời hôm nay không có')
      ) {
        setIssuesAndProposals('');
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedbackMsg(null);

    if (!/^\d{4}-\d{2}-\d{2}$/.test(selectedDate)) {
      setFeedbackMsg({ type: 'error', text: 'Ngày báo cáo không hợp lệ.' });
      return;
    }

    const parsedAttending = parseInt(attendingCount, 10);
    const parsedAbsent = parseInt(absentCount, 10);

    if (isNaN(parsedAttending) || parsedAttending < 0 || parsedAttending > 50000) {
      setFeedbackMsg({
        type: 'error',
        text: 'Vui lòng nhập số lượng học sinh đi học hợp lệ (từ 0 đến 50.000).',
      });
      return;
    }

    if (isNaN(parsedAbsent) || parsedAbsent < 0 || parsedAbsent > 50000) {
      setFeedbackMsg({
        type: 'error',
        text: 'Vui lòng nhập số lượng học sinh xin nghỉ hợp lệ (từ 0 đến 50.000).',
      });
      return;
    }

    const actualSum = parsedAttending + parsedAbsent;
    const parsedSoftware =
      softwareStudentCount.trim() === '' ? actualSum : parseInt(softwareStudentCount, 10);

    if (isNaN(parsedSoftware) || parsedSoftware < 0 || parsedSoftware > 50000) {
      setFeedbackMsg({
        type: 'error',
        text: 'Vui lòng nhập số lượng học sinh trên phần mềm hợp lệ (từ 0 đến 50.000).',
      });
      return;
    }

    const selectedBranchObj = branches.find((b) => b.branchCode === branchCode);
    const branchName = (selectedBranchObj?.branchName || branchCode).slice(0, 100);
    const cleanSoftwareNotes = (
      softwareDeploymentNotes.trim() ||
      'Đã cập nhật đầy đủ sĩ số và điểm danh học sinh trên phần mềm.'
    ).slice(0, 1000);
    const cleanGeneralNotes = (generalNotes.trim() || 'Không phát sinh theo phiếu báo cáo.').slice(
      0,
      1000
    );
    const cleanTeacherNotes = (
      teacherWorkNotes.trim() || 'Không phát sinh về tình hình giáo viên hoặc công việc trong ngày.'
    ).slice(0, 1000);
    const cleanIssues = (
      issuesAndProposals.trim() || 'Không có khó khăn hoặc đề xuất mới cần xử lý.'
    ).slice(0, 1000);
    const cleanAuthorName = (authorName.trim() || user.displayName || 'Quản lý cơ sở').slice(
      0,
      120
    );

    const docId = `${selectedDate}_${branchCode}`;
    const docPath = `daily_reports/${docId}`;

    setIsSubmitting(true);
    try {
      const payload = {
        reportDate: selectedDate,
        branchCode,
        branchName,
        attendingCount: parsedAttending,
        absentCount: parsedAbsent,
        softwareStudentCount: parsedSoftware,
        softwareDeploymentNotes: cleanSoftwareNotes,
        generalNotes: cleanGeneralNotes,
        teacherWorkNotes: cleanTeacherNotes,
        issuesAndProposals: cleanIssues,
        hasUrgentIssue,
        authorUid: user.uid,
        authorName: cleanAuthorName,
        createdAt: existingReport?.createdAt ? existingReport.createdAt : serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      await setDoc(doc(db, 'daily_reports', docId), payload);
      setFeedbackMsg({
        type: 'success',
        text: `Đã lưu phiếu báo cáo cơ sở ${branchName} ngày ${formatDateVN(selectedDate)} lên hệ thống BGĐ.`,
      });
      if (onSuccessSubmit) {
        onSuccessSubmit();
      }
    } catch (error) {
      handleFirestoreError(
        error,
        existingReport ? OperationType.UPDATE : OperationType.CREATE,
        docPath
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-8 items-start">
      {/* Mobile Quick Branch Selector Grid (Shown on top on mobile, sidebar on desktop) */}
      <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3.5 mb-3.5 border-b border-slate-100">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Chọn nhanh cơ sở báo cáo
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Ngày {formatDateVN(selectedDate)} · Đã nộp {reportsForDate.length}/{activeBranches.length} cơ sở
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            {selectedDate !== getTodayISO() && (
              <button
                type="button"
                onClick={() => onDateChange(getTodayISO())}
                className="text-xs text-blue-800 hover:underline px-1.5 py-1 cursor-pointer whitespace-nowrap"
              >
                Hôm nay
              </button>
            )}
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => onDateChange(e.target.value)}
              className="text-xs font-mono border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-700 bg-slate-50 focus:outline-none focus:border-blue-700"
            />
          </div>
        </div>

        {/* Mobile 2-column button grid (compact on phone) / Desktop vertical list */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-1 gap-2 lg:gap-0 lg:divide-y lg:divide-slate-100 lg:border lg:border-slate-200 lg:rounded-lg overflow-hidden">
          {activeBranches.map((branch) => {
            const report = reportsForDate.find((r) => r.branchCode === branch.branchCode);
            const isSelected = branch.branchCode === branchCode;
            const actualCount = report ? getActualTotalStudents(report) : 0;
            const swCount = report ? getSoftwareStudentCount(report) : 0;

            return (
              <button
                key={branch.branchCode}
                type="button"
                onClick={() => setBranchCode(branch.branchCode)}
                className={`min-h-[48px] w-full text-left px-3 py-2.5 flex flex-col lg:flex-row lg:items-center justify-between rounded-lg lg:rounded-none border lg:border-0 transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-blue-900 text-white border-blue-900 lg:bg-blue-50/90 lg:text-blue-950'
                    : 'bg-slate-50/70 lg:bg-white hover:bg-slate-100 lg:hover:bg-slate-50 text-slate-800 border-slate-200'
                }`}
              >
                <div className="min-w-0 pr-1">
                  <div className="text-xs sm:text-sm font-semibold truncate">
                    {branch.branchName}
                  </div>
                  <div
                    className={`text-[11px] mt-0.5 truncate ${
                      isSelected ? 'text-blue-100 lg:text-slate-600' : 'text-slate-500'
                    }`}
                  >
                    {report
                      ? `TT: ${formatNumberVN(actualCount)} · PM: ${formatNumberVN(swCount)}`
                      : 'Chưa gửi phiếu'}
                  </div>
                </div>

                <div className="shrink-0 mt-1 lg:mt-0">
                  {report ? (
                    <span
                      className={`text-[11px] font-medium ${
                        isSelected ? 'text-emerald-200 lg:text-emerald-700' : 'text-emerald-700'
                      }`}
                    >
                      Đã gửi
                    </span>
                  ) : (
                    <span
                      className={`text-[11px] ${
                        isSelected ? 'text-amber-200 lg:text-amber-700' : 'text-amber-700'
                      }`}
                    >
                      Chờ gửi
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Right column: Submission Form */}
      <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-4 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 mb-5 border-b border-slate-200">
          <div>
            <div className="text-xs text-slate-500 mb-0.5">
              Hệ thống giáo dục Chất lượng cao Việt Bắc · Phiếu báo cáo cuối ngày
            </div>
            <h1 className="text-lg sm:text-xl font-bold text-slate-900">
              {existingReport
                ? `Cập nhật báo cáo: Cơ sở ${branches.find((b) => b.branchCode === branchCode)?.branchName || branchCode}`
                : `Gửi báo cáo cuối ngày: Cơ sở ${branches.find((b) => b.branchCode === branchCode)?.branchName || branchCode}`}
            </h1>
          </div>
          <div className="text-xs text-slate-500 font-mono shrink-0">
            Ngày: {formatDateVN(selectedDate)}
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          {/* Row 1: Branch, Date, Manager Name */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 sm:gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Cơ sở báo cáo
              </label>
              <select
                value={branchCode}
                onChange={(e) => setBranchCode(e.target.value)}
                className="min-h-[44px] w-full text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white text-slate-900 focus:outline-none focus:border-blue-800"
              >
                {activeBranches.map((b) => (
                  <option key={b.branchCode} value={b.branchCode}>
                    Cơ sở {b.branchName}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Ngày báo cáo thực tế
              </label>
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => onDateChange(e.target.value)}
                required
                className="min-h-[44px] w-full text-sm font-mono border border-slate-300 rounded-lg px-3 py-2 bg-white text-slate-900 focus:outline-none focus:border-blue-800"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Người lập báo cáo (Quản lý)
              </label>
              <input
                type="text"
                value={authorName}
                onChange={(e) => setAuthorName(e.target.value)}
                maxLength={120}
                required
                placeholder="Nhập họ tên quản lý..."
                className="min-h-[44px] w-full text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white text-slate-900 focus:outline-none focus:border-blue-800"
              />
            </div>
          </div>

          {/* Row 2: Attendance & Software Student Comparison */}
          <div className="p-3.5 sm:p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-slate-800">
                1. Số liệu học sinh thực tế & đối soát trên phần mềm
              </h3>
              <button
                type="button"
                onClick={handleSyncSoftwareWithActual}
                className="text-xs font-medium text-blue-800 hover:underline cursor-pointer"
              >
                Gán số trên phần mềm = Tổng thực tế ({formatNumberVN(totalActualStudentsPreview)})
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  HS đi học thực tế <span className="text-red-600">*</span>
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={50000}
                  value={attendingCount}
                  onChange={(e) => setAttendingCount(e.target.value)}
                  required
                  placeholder="VD: 282"
                  className="min-h-[44px] w-full text-base font-mono font-semibold border border-slate-300 rounded-lg px-3 py-2 bg-white text-slate-900 focus:outline-none focus:border-blue-800"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  HS xin nghỉ <span className="text-red-600">*</span>
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={50000}
                  value={absentCount}
                  onChange={(e) => setAbsentCount(e.target.value)}
                  required
                  placeholder="VD: 4"
                  className="min-h-[44px] w-full text-base font-mono font-semibold border border-slate-300 rounded-lg px-3 py-2 bg-white text-slate-900 focus:outline-none focus:border-blue-800"
                />
              </div>

              <div className="col-span-2 sm:col-span-1">
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Số lượng HS trên phần mềm <span className="text-red-600">*</span>
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={50000}
                  value={softwareStudentCount}
                  onChange={(e) => setSoftwareStudentCount(e.target.value)}
                  placeholder={`Mặc định: ${totalActualStudentsPreview}`}
                  className="min-h-[44px] w-full text-base font-mono font-semibold border border-slate-300 rounded-lg px-3 py-2 bg-white text-slate-900 focus:outline-none focus:border-blue-800"
                />
              </div>
            </div>

            {/* Live Comparison Bar */}
            <div className="pt-2.5 border-t border-slate-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-600">
                <span>
                  Tổng thực tế:{' '}
                  <strong className="font-mono text-slate-900">
                    {formatNumberVN(totalActualStudentsPreview)} HS
                  </strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  Trên phần mềm:{' '}
                  <strong className="font-mono text-slate-900">
                    {formatNumberVN(parsedSoftwarePreview)} HS
                  </strong>
                </span>
              </div>

              <div className="font-mono font-medium">
                {diffSoftwareVsActual === 0 ? (
                  <span className="text-emerald-700">
                    Đối soát: Khớp 100% (Chênh lệch: 0)
                  </span>
                ) : diffSoftwareVsActual < 0 ? (
                  <span className="text-amber-800">
                    Đối soát: Phần mềm thiếu {formatNumberVN(Math.abs(diffSoftwareVsActual))} HS ({diffSoftwareVsActual})
                  </span>
                ) : (
                  <span className="text-blue-800">
                    Đối soát: Phần mềm nhiều hơn +{formatNumberVN(diffSoftwareVsActual)} HS
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Row 3: Software Deployment & Notes */}
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-slate-800">
                2. Công việc triển khai phần mềm & Tình hình hoạt động
              </h3>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleQuickPreset('normal')}
                  className="min-h-[34px] px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  Ổn định, khớp PM
                </button>
                <button
                  type="button"
                  onClick={() => handleQuickPreset('software-pending')}
                  className="min-h-[34px] px-2.5 py-1 text-xs font-medium text-blue-900 bg-blue-50 hover:bg-blue-100 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  Đang bổ sung HS lên PM
                </button>
                <button
                  type="button"
                  onClick={() => handleQuickPreset('has-issue')}
                  className="min-h-[34px] px-2.5 py-1 text-xs font-medium text-amber-900 bg-amber-100 hover:bg-amber-200 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  Có vấn đề cần chỉ đạo
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Báo cáo công việc triển khai phần mềm (Đối soát dữ liệu, nhập liệu, điểm danh)
              </label>
              <textarea
                rows={2}
                value={softwareDeploymentNotes}
                onChange={(e) => setSoftwareDeploymentNotes(e.target.value)}
                maxLength={1000}
                required
                placeholder="Ví dụ: Đã cập nhật đầy đủ sĩ số và điểm danh trên phần mềm..."
                className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white text-slate-900 focus:outline-none focus:border-blue-800"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Tình hình chung / Ghi chú tại cơ sở (Mục II bảng tổng hợp)
              </label>
              <textarea
                rows={2}
                value={generalNotes}
                onChange={(e) => setGeneralNotes(e.target.value)}
                maxLength={1000}
                required
                placeholder="Không phát sinh theo phiếu báo cáo."
                className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white text-slate-900 focus:outline-none focus:border-blue-800"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Tình hình giáo viên & công việc trong ngày
              </label>
              <textarea
                rows={2}
                value={teacherWorkNotes}
                onChange={(e) => setTeacherWorkNotes(e.target.value)}
                maxLength={1000}
                required
                placeholder="Không phát sinh về tình hình giáo viên hoặc công việc trong ngày."
                className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white text-slate-900 focus:outline-none focus:border-blue-800"
              />
            </div>

            <div>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 mb-1.5">
                <label className="block text-xs font-medium text-slate-700">
                  Vấn đề khó khăn / Đề xuất cần BGĐ xử lý, chỉ đạo
                </label>
                <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer py-1">
                  <input
                    type="checkbox"
                    checked={hasUrgentIssue}
                    onChange={(e) => setHasUrgentIssue(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-blue-800 focus:ring-blue-800"
                  />
                  <span>Đánh dấu cần Ban lãnh đạo xử lý / chỉ đạo</span>
                </label>
              </div>
              <textarea
                rows={2}
                value={issuesAndProposals}
                onChange={(e) => setIssuesAndProposals(e.target.value)}
                maxLength={1000}
                required
                placeholder="Nhập khó khăn hoặc đề xuất cụ thể..."
                className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white text-slate-900 focus:outline-none focus:border-blue-800"
              />
            </div>
          </div>

          {feedbackMsg && (
            <div
              className={`p-3.5 rounded-lg border text-xs flex items-center gap-2.5 ${
                feedbackMsg.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-red-50 border-red-200 text-red-900'
              }`}
            >
              {feedbackMsg.type === 'success' ? (
                <Check className="w-4 h-4 text-emerald-700 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 text-red-700 shrink-0" />
              )}
              <span>{feedbackMsg.text}</span>
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-100">
            <span className="text-xs text-slate-500">
              {existingReport
                ? 'Phiếu này đã được gửi trước đó. Nhấn lưu để cập nhật số liệu mới nhất.'
                : 'Dữ liệu sau khi gửi sẽ tự động cộng dồn vào Báo cáo Tổng hợp BGĐ.'}
            </span>

            <button
              type="submit"
              disabled={isSubmitting}
              className="min-h-[46px] w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs sm:text-sm font-semibold text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              {existingReport ? (
                <>
                  <FileEdit className="w-4 h-4" />
                  <span>{isSubmitting ? 'Đang cập nhật...' : 'Cập nhật phiếu báo cáo'}</span>
                </>
              ) : (
                <>
                  <Send className="w-4 h-4" />
                  <span>{isSubmitting ? 'Đang gửi báo cáo...' : 'Gửi báo cáo lên BGĐ'}</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
