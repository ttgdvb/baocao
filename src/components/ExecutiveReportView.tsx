import React, { useState } from 'react';
import { User } from 'firebase/auth';
import { doc, setDoc, serverTimestamp } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  BranchConfig,
  DailyReport,
  SAMPLE_REPORTS_DATA,
  formatDateVN,
  formatNumberVN,
  getActualTotalStudents,
  getSoftwareStudentCount,
  getTodayISO,
} from '../types';
import {
  Printer,
  Copy,
  Check,
  Database,
  Edit3,
  PlusCircle,
  Download,
} from 'lucide-react';

interface ExecutiveReportViewProps {
  user: User | null;
  selectedDate: string;
  onDateChange: (date: string) => void;
  branches: BranchConfig[];
  reportsForDate: DailyReport[];
  onSelectBranchToReport: (branchCode: string) => void;
  onRequestLogin?: () => void;
}

export const ExecutiveReportView: React.FC<ExecutiveReportViewProps> = ({
  user,
  selectedDate,
  onDateChange,
  branches,
  reportsForDate,
  onSelectBranchToReport,
  onRequestLogin,
}) => {
  const [copied, setCopied] = useState(false);
  const [isSeeding, setIsSeeding] = useState(false);
  const [filterMode, setFilterMode] = useState<'submitted_only' | 'all_branches'>('all_branches');

  const activeBranches = [...branches]
    .filter((b) => b.isActive)
    .sort((a, b) => a.sortOrder - b.sortOrder);

  // Map reports in the canonical order of branches
  const orderedSubmittedReports: DailyReport[] = [];
  activeBranches.forEach((b) => {
    const found = reportsForDate.find((r) => r.branchCode === b.branchCode);
    if (found) {
      orderedSubmittedReports.push(found);
    }
  });
  reportsForDate.forEach((r) => {
    if (!orderedSubmittedReports.some((o) => o.id === r.id)) {
      orderedSubmittedReports.push(r);
    }
  });

  const totalReportsCount = orderedSubmittedReports.length;
  const totalAttending = orderedSubmittedReports.reduce((sum, r) => sum + r.attendingCount, 0);
  const totalAbsent = orderedSubmittedReports.reduce((sum, r) => sum + r.absentCount, 0);
  const totalActualStudents = orderedSubmittedReports.reduce(
    (sum, r) => sum + getActualTotalStudents(r),
    0
  );
  const totalSoftwareStudents = orderedSubmittedReports.reduce(
    (sum, r) => sum + getSoftwareStudentCount(r),
    0
  );
  const totalSoftwareDiff = totalSoftwareStudents - totalActualStudents;

  const formattedDate = formatDateVN(selectedDate);
  const paddedReportCount = String(totalReportsCount).padStart(2, '0');

  // Identify highest attending branch
  const highestAttendingReport =
    orderedSubmittedReports.length > 0
      ? [...orderedSubmittedReports].sort((a, b) => b.attendingCount - a.attendingCount)[0]
      : null;

  // Branches with discrepancy between actual total students and software student count
  const discrepancyReports = orderedSubmittedReports.filter(
    (r) => getSoftwareStudentCount(r) !== getActualTotalStudents(r)
  );

  // Synthesize Section III: TÌNH HÌNH TRIỂN KHAI PHẦN MỀM & ĐỐI SOÁT SỐ LIỆU HỌC SINH
  const buildSoftwareSectionText = (): string => {
    if (orderedSubmittedReports.length === 0) {
      return `Chưa có số liệu đối soát triển khai phần mềm trong ngày ${formattedDate}.`;
    }

    const syncRate =
      totalActualStudents > 0
        ? ((totalSoftwareStudents / totalActualStudents) * 100).toFixed(1)
        : '100.0';

    if (discrepancyReports.length === 0) {
      return `Trong ngày ${formattedDate}, tổng số học sinh thực tế tại ${paddedReportCount} cơ sở (bao gồm đi học và xin nghỉ) là ${formatNumberVN(
        totalActualStudents
      )} học sinh, số lượng học sinh ghi nhận trên phần mềm là ${formatNumberVN(
        totalSoftwareStudents
      )} học sinh (đạt tỷ lệ đồng bộ 100%, chênh lệch 0 học sinh). Các cơ sở đã thực hiện cập nhật đầy đủ sĩ số và điểm danh trên phần mềm theo đúng quy định.`;
    }

    const detailDiffs = discrepancyReports
      .map((r) => {
        const actual = getActualTotalStudents(r);
        const sw = getSoftwareStudentCount(r);
        const diff = sw - actual;
        const diffText =
          diff < 0
            ? `phần mềm ít hơn thực tế ${formatNumberVN(Math.abs(diff))} HS`
            : `phần mềm nhiều hơn thực tế +${formatNumberVN(diff)} HS`;
        return `${r.branchName} (thực tế ${formatNumberVN(actual)} HS, trên phần mềm ${formatNumberVN(
          sw
        )} HS — ${diffText}${
          r.softwareDeploymentNotes ? `, ghi nhận: ${r.softwareDeploymentNotes}` : ''
        })`;
      })
      .join('; ');

    return `Theo số liệu đối soát ngày ${formattedDate}, tổng số học sinh thực tế (đi học + xin nghỉ) là ${formatNumberVN(
      totalActualStudents
    )} học sinh, tổng số lượng học sinh trên phần mềm là ${formatNumberVN(
      totalSoftwareStudents
    )} học sinh (tỷ lệ đồng bộ đạt ${syncRate}%, tổng chênh lệch ${
      totalSoftwareDiff > 0 ? `+${formatNumberVN(totalSoftwareDiff)}` : formatNumberVN(totalSoftwareDiff)
    } học sinh). Ghi nhận ${
      discrepancyReports.length
    } cơ sở có chênh lệch số liệu giữa thực tế và phần mềm cần rà soát: ${detailDiffs}.`;
  };

  // Synthesize Section IV: VẤN ĐỀ CẦN XỬ LÝ / CHỈ ĐẠO
  const buildIssuesSectionText = (): string => {
    if (orderedSubmittedReports.length === 0) {
      return `Chưa có phiếu báo cáo nào được ghi nhận trong ngày ${formattedDate}.`;
    }

    const urgentReports = orderedSubmittedReports.filter(
      (r) =>
        r.hasUrgentIssue ||
        (r.issuesAndProposals &&
          !r.issuesAndProposals.toLowerCase().includes('không có') &&
          !r.issuesAndProposals.toLowerCase().includes('không phát sinh'))
    );

    const specialNoteReports = orderedSubmittedReports.filter((r) =>
      r.issuesAndProposals.toLowerCase().includes('tạm thời hôm nay không có')
    );

    if (urgentReports.length === 0) {
      let base = `Theo các phiếu báo cáo ngày ${formattedDate}, các cơ sở không ghi nhận khó khăn hoặc đề xuất cần Ban lãnh đạo xử lý.`;
      if (specialNoteReports.length > 0) {
        const names = specialNoteReports.map((r) => r.branchName).join(', ');
        base += ` ${names} ghi nhận tình hình trong ngày “tạm thời hôm nay không có” khó khăn và “tạm thời chưa có” đề xuất.`;
      }
      return base;
    }

    const detailParts = urgentReports.map(
      (r) => `Cơ sở ${r.branchName} báo cáo: ${r.issuesAndProposals}`
    );
    return `Theo các phiếu báo cáo ngày ${formattedDate}, ghi nhận ${urgentReports.length} cơ sở có vấn đề/đề xuất cần Ban lãnh đạo xem xét chỉ đạo: ${detailParts.join(' ')}`;
  };

  // Synthesize Section V: NHẬN ĐỊNH CHUNG
  const buildGeneralAssessmentText = (): string => {
    if (orderedSubmittedReports.length === 0) {
      return `Trong ngày ${formattedDate}, hiện chưa có cơ sở nào gửi phiếu báo cáo lên hệ thống.`;
    }

    const highestPart = highestAttendingReport
      ? ` ${highestAttendingReport.branchName} có số học sinh đi học cao nhất với ${formatNumberVN(
          highestAttendingReport.attendingCount
        )} học sinh.`
      : '';

    const softwareSummaryPart =
      discrepancyReports.length === 0
        ? ` Công tác triển khai phần mềm tại các cơ sở đạt 100% đồng bộ giữa số lượng học sinh thực tế (${formatNumberVN(
            totalActualStudents
          )} HS) và số lượng trên phần mềm.`
        : ` Về công tác triển khai phần mềm, toàn hệ thống ghi nhận ${formatNumberVN(
            totalSoftwareStudents
          )}/${formatNumberVN(totalActualStudents)} học sinh trên phần mềm (còn ${
            discrepancyReports.length
          } cơ sở đang rà soát điều chỉnh độ lệch số liệu).`;

    const abnormalTeacherReports = orderedSubmittedReports.filter(
      (r) =>
        r.teacherWorkNotes &&
        !r.teacherWorkNotes.toLowerCase().includes('không phát sinh') &&
        !r.teacherWorkNotes.toLowerCase().includes('bình thường') &&
        !r.teacherWorkNotes.toLowerCase().includes('ổn định')
    );

    const urgentReports = orderedSubmittedReports.filter((r) => r.hasUrgentIssue);

    let closingPart =
      ' Các cơ sở đều không ghi nhận phát sinh về tình hình giáo viên hoặc công việc trong ngày; không có khó khăn và đề xuất mới cần xử lý theo nội dung phiếu báo cáo.';

    if (abnormalTeacherReports.length > 0 || urgentReports.length > 0) {
      const notesList = abnormalTeacherReports
        .map((r) => `${r.branchName} (${r.teacherWorkNotes})`)
        .join('; ');
      closingPart = ` Về tình hình giáo viên và công việc trong ngày: ${
        notesList || 'các cơ sở duy trì ổn định'
      }. Có ${urgentReports.length} đề xuất/khó khăn cần Ban Giám Đốc cho ý kiến chỉ đạo.`;
    }

    return `Trong ngày ${formattedDate}, có ${paddedReportCount} cơ sở gửi báo cáo, ghi nhận ${formatNumberVN(
      totalAttending
    )} học sinh đi học và ${formatNumberVN(
      totalAbsent
    )} học sinh xin nghỉ.${highestPart}${softwareSummaryPart}${closingPart}`;
  };

  const sectionSoftwareText = buildSoftwareSectionText();
  const sectionIssuesText = buildIssuesSectionText();
  const sectionAssessmentText = buildGeneralAssessmentText();

  const handleSeedSampleForSelectedDate = async () => {
    if (!user) {
      if (onRequestLogin) onRequestLogin();
      return;
    }
    setIsSeeding(true);
    try {
      for (const sample of SAMPLE_REPORTS_DATA) {
        const docId = `${selectedDate}_${sample.branchCode}`;
        await setDoc(doc(db, 'daily_reports', docId), {
          reportDate: selectedDate,
          branchCode: sample.branchCode,
          branchName: sample.branchName,
          attendingCount: sample.attendingCount,
          absentCount: sample.absentCount,
          softwareStudentCount: sample.softwareStudentCount,
          softwareDeploymentNotes: sample.softwareDeploymentNotes,
          generalNotes: sample.generalNotes,
          teacherWorkNotes: sample.teacherWorkNotes,
          issuesAndProposals: sample.issuesAndProposals,
          hasUrgentIssue: sample.hasUrgentIssue,
          authorUid: user.uid,
          authorName: user.displayName || `Quản lý ${sample.branchName}`,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'daily_reports');
    } finally {
      setIsSeeding(false);
    }
  };

  const handleCopyPlainTextReport = async () => {
    const lines: string[] = [
      'HỆ THỐNG GIÁO DỤC CHẤT LƯỢNG CAO VIỆT BẮC',
      'BÁO CÁO TỔNG HỢP TÌNH HÌNH HOẠT ĐỘNG CÁC CƠ SỞ',
      `NGÀY ${formattedDate}`,
      '',
      'I. TÌNH HÌNH CHUNG',
      `Có ${paddedReportCount} phiếu báo cáo theo ngày báo cáo ${formattedDate}. Theo số liệu ghi nhận trong các phiếu, tổng số học sinh đi học là ${formatNumberVN(
        totalAttending
      )} và học sinh xin nghỉ là ${formatNumberVN(
        totalAbsent
      )} (tổng sĩ số thực tế: ${formatNumberVN(
        totalActualStudents
      )}, số học sinh trên phần mềm: ${formatNumberVN(
        totalSoftwareStudents
      )}). Số liệu được tổng hợp theo đúng cột “NGÀY BÁO CÁO”.`,
      `- Số phiếu báo cáo: ${paddedReportCount}`,
      `- Học sinh đi học: ${formatNumberVN(totalAttending)}`,
      `- Học sinh xin nghỉ: ${formatNumberVN(totalAbsent)}`,
      `- Tổng HS thực tế / Trên phần mềm: ${formatNumberVN(totalActualStudents)} / ${formatNumberVN(
        totalSoftwareStudents
      )} (Chênh lệch: ${totalSoftwareDiff > 0 ? `+${totalSoftwareDiff}` : totalSoftwareDiff})`,
      '',
      'II. TỔNG HỢP THEO CƠ SỞ',
      ...orderedSubmittedReports.map((r) => {
        const actual = getActualTotalStudents(r);
        const sw = getSoftwareStudentCount(r);
        const diff = sw - actual;
        return `• ${r.branchName}: Đi học ${formatNumberVN(
          r.attendingCount
        )} | Xin nghỉ ${formatNumberVN(r.absentCount)} | Thực tế: ${formatNumberVN(
          actual
        )} | Phần mềm: ${formatNumberVN(sw)} (${
          diff === 0 ? 'Khớp' : diff > 0 ? `+${diff}` : diff
        }) | Triển khai PM: ${r.softwareDeploymentNotes || 'Đã đồng bộ'} | Ghi chú: ${
          r.generalNotes
        }`;
      }),
      '',
      'III. TÌNH HÌNH TRIỂN KHAI PHẦN MỀM & ĐỐI SOÁT SỐ LƯỢNG HỌC SINH',
      sectionSoftwareText,
      '',
      'IV. VẤN ĐỀ CẦN XỬ LÝ / CHỈ ĐẠO',
      sectionIssuesText,
      '',
      'V. NHẬN ĐỊNH CHUNG',
      sectionAssessmentText,
    ];

    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  };

  const handleExportCSV = () => {
    const headers = [
      'Ngày báo cáo',
      'Cơ sở',
      'Học sinh đi học',
      'Học sinh xin nghỉ',
      'Tổng HS thực tế',
      'Số HS trên phần mềm',
      'Chênh lệch (Phần mềm - Thực tế)',
      'Công việc triển khai phần mềm',
      'Tình hình / Ghi chú',
      'Tình hình GV & Công việc',
      'Vấn đề / Đề xuất BGĐ',
      'Người báo cáo',
    ];
    const rows = orderedSubmittedReports.map((r) => {
      const actual = getActualTotalStudents(r);
      const sw = getSoftwareStudentCount(r);
      const diff = sw - actual;
      const swNotes = r.softwareDeploymentNotes || 'Đã đồng bộ sĩ số trên phần mềm.';
      return [
        formattedDate,
        r.branchName,
        String(r.attendingCount),
        String(r.absentCount),
        String(actual),
        String(sw),
        String(diff),
        `"${swNotes.replace(/"/g, '""')}"`,
        `"${r.generalNotes.replace(/"/g, '""')}"`,
        `"${r.teacherWorkNotes.replace(/"/g, '""')}"`,
        `"${r.issuesAndProposals.replace(/"/g, '""')}"`,
        `"${r.authorName.replace(/"/g, '""')}"`,
      ];
    });

    const csvContent =
      '\uFEFF' + [headers.join(','), ...rows.map((row) => row.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `Bao_cao_Viet_Bac_${selectedDate}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const missingBranches = activeBranches.filter(
    (b) => !reportsForDate.some((r) => r.branchCode === b.branchCode)
  );

  const todayISO = getTodayISO();

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Control Toolbar (Hidden when printing, responsive grid on mobile) */}
      <div className="no-print bg-white border border-slate-200 rounded-xl p-3.5 sm:p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4">
          <div className="w-full sm:w-auto">
            <label className="block text-xs text-slate-500 mb-1">
              Chọn ngày báo cáo thực tế
            </label>
            <div className="flex items-center gap-2">
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => onDateChange(e.target.value)}
                className="flex-1 sm:flex-initial min-h-[40px] text-sm font-mono font-medium border border-slate-300 rounded-lg px-3 py-1.5 bg-white text-slate-900 focus:outline-none focus:border-blue-800"
              />
              {selectedDate !== todayISO && (
                <button
                  type="button"
                  onClick={() => onDateChange(todayISO)}
                  className="min-h-[40px] px-3 py-1.5 text-xs font-medium text-blue-900 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  Hôm nay
                </button>
              )}
            </div>
          </div>

          <div className="h-8 w-px bg-slate-200 hidden sm:block" />

          <div className="w-full sm:w-auto">
            <div className="text-xs text-slate-500 mb-1">Chế độ hiển thị Mục II</div>
            <div className="grid grid-cols-2 sm:inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setFilterMode('all_branches')}
                className={`min-h-[34px] px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  filterMode === 'all_branches'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Tất cả cơ sở ({activeBranches.length})
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('submitted_only')}
                className={`min-h-[34px] px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  filterMode === 'submitted_only'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Đã nộp ({totalReportsCount})
              </button>
            </div>
          </div>
        </div>

        {/* Action buttons: 2x2 grid on mobile, inline flex on desktop */}
        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleSeedSampleForSelectedDate}
            disabled={isSeeding}
            className="min-h-[42px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
            title={`Nạp bộ dữ liệu mẫu 08 cơ sở vào ngày đang chọn (${formattedDate})`}
          >
            <Database className="w-3.5 h-3.5 text-slate-600 shrink-0" />
            <span className="truncate">
              {isSeeding ? 'Đang nạp...' : 'Nạp số liệu mẫu'}
            </span>
          </button>

          <button
            type="button"
            onClick={handleExportCSV}
            disabled={orderedSubmittedReports.length === 0}
            className="min-h-[42px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Xuất Excel</span>
          </button>

          <button
            type="button"
            onClick={handleCopyPlainTextReport}
            className="min-h-[42px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                <span className="text-emerald-700 truncate">Đã sao chép</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">Sao chép văn bản</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            className="min-h-[42px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-900 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Printer className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">In / Xuất PDF</span>
          </button>
        </div>
      </div>

      {/* Missing branches prompt banner (Hidden when printing) */}
      {missingBranches.length > 0 && (
        <div className="no-print bg-amber-50/90 border border-amber-200 rounded-xl px-3.5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="text-xs text-amber-950 leading-relaxed">
            <span className="font-semibold">
              Còn {missingBranches.length}/{activeBranches.length} cơ sở chưa gửi báo cáo ngày{' '}
              {formattedDate}:
            </span>{' '}
            {missingBranches.map((b) => b.branchName).join(', ')}.
          </div>
          <button
            type="button"
            onClick={() => onSelectBranchToReport(missingBranches[0].branchCode)}
            className="min-h-[40px] w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-950 bg-amber-200/80 hover:bg-amber-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <PlusCircle className="w-3.5 h-3.5" />
            <span>Nhập báo cáo cho {missingBranches[0].branchName}</span>
          </button>
        </div>
      )}

      {/* OFFICIAL VIET BAC DOCUMENT SHEET */}
      <div className="bg-white border border-slate-300 rounded-xl p-4 sm:p-10 lg:p-12 max-w-5xl mx-auto shadow-2xs print:border-0 print:p-0 print:shadow-none">
        {/* Document Header */}
        <div className="text-center font-document text-slate-950 mb-6 sm:mb-8 space-y-1">
          <div className="text-sm sm:text-lg font-bold tracking-tight">
            HỆ THỐNG GIÁO DỤC CHẤT LƯỢNG CAO VIỆT BẮC
          </div>
          <div className="text-base sm:text-xl font-bold tracking-tight">
            BÁO CÁO TỔNG HỢP TÌNH HÌNH HOẠT ĐỘNG CÁC CƠ SỞ
          </div>
          <div className="text-sm sm:text-lg font-bold">
            NGÀY {formattedDate}
          </div>
        </div>

        {/* SECTION I: TÌNH HÌNH CHUNG */}
        <div className="mb-6 sm:mb-7">
          <h2 className="text-sm sm:text-base font-bold text-slate-950 mb-2">
            I. TÌNH HÌNH CHUNG
          </h2>
          <p className="font-document text-sm sm:text-base text-slate-900 leading-relaxed mb-4">
            Có <span className="font-mono font-semibold">{paddedReportCount}</span> phiếu báo cáo
            theo ngày báo cáo <span className="font-mono">{formattedDate}</span>. Theo số liệu ghi
            nhận trong các phiếu, tổng số học sinh đi học là{' '}
            <span className="font-mono font-semibold">{formatNumberVN(totalAttending)}</span> và học
            sinh xin nghỉ là{' '}
            <span className="font-mono font-semibold">{formatNumberVN(totalAbsent)}</span> (tổng số
            học sinh thực tế là{' '}
            <span className="font-mono font-semibold">{formatNumberVN(totalActualStudents)}</span>,
            số lượng học sinh trên phần mềm là{' '}
            <span className="font-mono font-semibold">{formatNumberVN(totalSoftwareStudents)}</span>
            ). Số liệu được tổng hợp theo đúng cột “NGÀY BÁO CÁO”.
          </p>

          {/* Mobile 2x3 Grid for Section I (Shown on mobile screens, hidden on sm+ and print) */}
          <div className="sm:hidden print:hidden grid grid-cols-2 gap-2 font-document">
            <div className="border border-slate-900 p-2.5 text-center">
              <div className="text-[11px] font-bold text-slate-700">SỐ PHIẾU BÁO CÁO</div>
              <div className="font-mono font-bold text-base text-slate-950 mt-0.5">
                {paddedReportCount}
              </div>
            </div>
            <div className="border border-slate-900 p-2.5 text-center">
              <div className="text-[11px] font-bold text-slate-700">HỌC SINH ĐI HỌC</div>
              <div className="font-mono font-bold text-base text-slate-950 mt-0.5">
                {formatNumberVN(totalAttending)}
              </div>
            </div>
            <div className="border border-slate-900 p-2.5 text-center">
              <div className="text-[11px] font-bold text-slate-700">HỌC SINH XIN NGHỈ</div>
              <div className="font-mono font-bold text-base text-slate-950 mt-0.5">
                {formatNumberVN(totalAbsent)}
              </div>
            </div>
            <div className="border border-slate-900 p-2.5 text-center">
              <div className="text-[11px] font-bold text-slate-700">TỔNG HS THỰC TẾ</div>
              <div className="font-mono font-bold text-base text-slate-950 mt-0.5">
                {formatNumberVN(totalActualStudents)}
              </div>
            </div>
            <div className="border border-slate-900 p-2.5 text-center">
              <div className="text-[11px] font-bold text-slate-700">HS TRÊN PHẦN MỀM</div>
              <div className="font-mono font-bold text-base text-slate-950 mt-0.5">
                {formatNumberVN(totalSoftwareStudents)}
              </div>
            </div>
            <div className="border border-slate-900 p-2.5 text-center">
              <div className="text-[11px] font-bold text-slate-700">CHÊNH LỆCH (PM - TT)</div>
              <div className="font-mono font-bold text-base text-slate-950 mt-0.5">
                {totalSoftwareDiff === 0
                  ? '0 (Khớp)'
                  : totalSoftwareDiff > 0
                  ? `+${formatNumberVN(totalSoftwareDiff)}`
                  : formatNumberVN(totalSoftwareDiff)}
              </div>
            </div>
          </div>

          {/* Desktop & Print Table for Section I */}
          <div className="hidden sm:block print:block overflow-x-auto">
            <table className="w-full border-collapse border border-slate-900 font-document text-sm sm:text-base">
              <thead>
                <tr className="bg-slate-50/70">
                  <th className="border border-slate-900 px-3 py-2 text-center font-bold">
                    SỐ PHIẾU BÁO CÁO
                  </th>
                  <th className="border border-slate-900 px-3 py-2 text-center font-bold">
                    HỌC SINH ĐI HỌC
                  </th>
                  <th className="border border-slate-900 px-3 py-2 text-center font-bold">
                    HỌC SINH XIN NGHỈ
                  </th>
                  <th className="border border-slate-900 px-3 py-2 text-center font-bold">
                    TỔNG HS THỰC TẾ
                  </th>
                  <th className="border border-slate-900 px-3 py-2 text-center font-bold">
                    HS TRÊN PHẦN MỀM
                  </th>
                  <th className="border border-slate-900 px-3 py-2 text-center font-bold">
                    CHÊNH LỆCH (PM - TT)
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="border border-slate-900 px-3 py-2.5 text-center font-mono font-bold text-base">
                    {paddedReportCount}
                  </td>
                  <td className="border border-slate-900 px-3 py-2.5 text-center font-mono font-bold text-base">
                    {formatNumberVN(totalAttending)}
                  </td>
                  <td className="border border-slate-900 px-3 py-2.5 text-center font-mono font-bold text-base">
                    {formatNumberVN(totalAbsent)}
                  </td>
                  <td className="border border-slate-900 px-3 py-2.5 text-center font-mono font-bold text-base">
                    {formatNumberVN(totalActualStudents)}
                  </td>
                  <td className="border border-slate-900 px-3 py-2.5 text-center font-mono font-bold text-base">
                    {formatNumberVN(totalSoftwareStudents)}
                  </td>
                  <td className="border border-slate-900 px-3 py-2.5 text-center font-mono font-bold text-base">
                    {totalSoftwareDiff === 0
                      ? '0 (Khớp)'
                      : totalSoftwareDiff > 0
                      ? `+${formatNumberVN(totalSoftwareDiff)}`
                      : formatNumberVN(totalSoftwareDiff)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        {/* SECTION II: TỔNG HỢP THEO CƠ SỞ & ĐỐI SOÁT PHẦN MỀM */}
        <div className="mb-6 sm:mb-7">
          <h2 className="text-sm sm:text-base font-bold text-slate-950 mb-2.5">
            II. TỔNG HỢP THEO CƠ SỞ & ĐỐI SOÁT PHẦN MỀM
          </h2>

          {/* Mobile Stacked Cards for Section II (No horizontal scroll needed on phone, hidden on md+ and print) */}
          <div className="md:hidden print:hidden space-y-2.5 font-document">
            {filterMode === 'all_branches' ? (
              activeBranches.map((branch) => {
                const report = reportsForDate.find((r) => r.branchCode === branch.branchCode);
                const actualTotal = report ? getActualTotalStudents(report) : 0;
                const swTotal = report ? getSoftwareStudentCount(report) : 0;
                const diff = swTotal - actualTotal;

                return (
                  <div
                    key={branch.branchCode}
                    className="border border-slate-900 rounded-lg p-3 bg-white space-y-2"
                  >
                    <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                      <div className="font-bold text-base text-slate-950">
                        Cơ sở {branch.branchName}
                      </div>
                      <button
                        type="button"
                        onClick={() => onSelectBranchToReport(branch.branchCode)}
                        className="font-sans text-xs font-medium text-blue-900 bg-blue-50 px-2.5 py-1 rounded-md inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Edit3 className="w-3 h-3" />
                        <span>{report ? 'Sửa phiếu' : 'Nhập phiếu'}</span>
                      </button>
                    </div>

                    {report ? (
                      <>
                        <div className="grid grid-cols-3 gap-2 text-center bg-slate-50 p-2 rounded border border-slate-200/80 font-sans">
                          <div>
                            <div className="text-[11px] text-slate-500">Đi học / Nghỉ</div>
                            <div className="font-mono font-bold text-xs text-slate-900 mt-0.5">
                              {formatNumberVN(report.attendingCount)} / {formatNumberVN(report.absentCount)}
                            </div>
                          </div>
                          <div>
                            <div className="text-[11px] text-slate-500">Tổng thực tế</div>
                            <div className="font-mono font-bold text-xs text-slate-900 mt-0.5">
                              {formatNumberVN(actualTotal)}
                            </div>
                          </div>
                          <div>
                            <div className="text-[11px] text-slate-500">Phần mềm</div>
                            <div className="font-mono font-bold text-xs text-slate-900 mt-0.5">
                              {formatNumberVN(swTotal)}{' '}
                              <span
                                className={
                                  diff === 0
                                    ? 'text-emerald-700'
                                    : diff > 0
                                    ? 'text-blue-800'
                                    : 'text-amber-800'
                                }
                              >
                                ({diff === 0 ? 'Khớp' : diff > 0 ? `+${diff}` : diff})
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="text-xs sm:text-sm space-y-1 pt-0.5">
                          <div>
                            <span className="font-bold">Triển khai PM:</span>{' '}
                            {report.softwareDeploymentNotes ||
                              'Đã đồng bộ sĩ số và điểm danh trên phần mềm.'}
                          </div>
                          <div>
                            <span className="font-bold">Tình hình / Ghi chú:</span>{' '}
                            {report.generalNotes}
                          </div>
                        </div>
                      </>
                    ) : (
                      <div className="text-xs font-sans text-amber-800 py-1">
                        Chưa gửi phiếu báo cáo ngày {formattedDate}.
                      </div>
                    )}
                  </div>
                );
              })
            ) : orderedSubmittedReports.length > 0 ? (
              orderedSubmittedReports.map((report) => {
                const actualTotal = getActualTotalStudents(report);
                const swTotal = getSoftwareStudentCount(report);
                const diff = swTotal - actualTotal;

                return (
                  <div
                    key={report.id}
                    className="border border-slate-900 rounded-lg p-3 bg-white space-y-2"
                  >
                    <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                      <div className="font-bold text-base text-slate-950">
                        Cơ sở {report.branchName}
                      </div>
                      <button
                        type="button"
                        onClick={() => onSelectBranchToReport(report.branchCode)}
                        className="font-sans text-xs font-medium text-blue-900 bg-blue-50 px-2.5 py-1 rounded-md inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Edit3 className="w-3 h-3" />
                        <span>Sửa phiếu</span>
                      </button>
                    </div>

                    <div className="grid grid-cols-3 gap-2 text-center bg-slate-50 p-2 rounded border border-slate-200/80 font-sans">
                      <div>
                        <div className="text-[11px] text-slate-500">Đi học / Nghỉ</div>
                        <div className="font-mono font-bold text-xs text-slate-900 mt-0.5">
                          {formatNumberVN(report.attendingCount)} / {formatNumberVN(report.absentCount)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">Tổng thực tế</div>
                        <div className="font-mono font-bold text-xs text-slate-900 mt-0.5">
                          {formatNumberVN(actualTotal)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">Phần mềm</div>
                        <div className="font-mono font-bold text-xs text-slate-900 mt-0.5">
                          {formatNumberVN(swTotal)}{' '}
                          <span
                            className={
                              diff === 0
                                ? 'text-emerald-700'
                                : diff > 0
                                ? 'text-blue-800'
                                : 'text-amber-800'
                            }
                          >
                            ({diff === 0 ? 'Khớp' : diff > 0 ? `+${diff}` : diff})
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="text-xs sm:text-sm space-y-1 pt-0.5">
                      <div>
                        <span className="font-bold">Triển khai PM:</span>{' '}
                        {report.softwareDeploymentNotes ||
                          'Đã đồng bộ sĩ số và điểm danh trên phần mềm.'}
                      </div>
                      <div>
                        <span className="font-bold">Tình hình / Ghi chú:</span>{' '}
                        {report.generalNotes}
                      </div>
                    </div>
                  </div>
                );
              })
            ) : (
              <div className="border border-slate-900 rounded-lg p-6 text-center font-sans text-sm text-slate-500">
                Chưa có cơ sở nào nộp báo cáo trong ngày {formattedDate}.
              </div>
            )}
          </div>

          {/* Desktop & Print Table for Section II */}
          <div className="hidden md:block print:block overflow-x-auto">
            <table className="w-full border-collapse border border-slate-900 font-document text-sm sm:text-base">
              <thead>
                <tr className="bg-slate-50/70">
                  <th className="border border-slate-900 px-2.5 py-2 text-left font-bold w-[14%]">
                    Cơ sở
                  </th>
                  <th className="border border-slate-900 px-2.5 py-2 text-center font-bold w-[9%]">
                    Đi học
                  </th>
                  <th className="border border-slate-900 px-2.5 py-2 text-center font-bold w-[9%]">
                    Xin nghỉ
                  </th>
                  <th className="border border-slate-900 px-2.5 py-2 text-center font-bold w-[10%]">
                    Tổng thực tế
                  </th>
                  <th className="border border-slate-900 px-2.5 py-2 text-center font-bold w-[10%]">
                    Trên phần mềm
                  </th>
                  <th className="border border-slate-900 px-2.5 py-2 text-center font-bold w-[9%]">
                    Chênh lệch
                  </th>
                  <th className="border border-slate-900 px-2.5 py-2 text-left font-bold w-[21%]">
                    Công việc triển khai phần mềm
                  </th>
                  <th className="border border-slate-900 px-2.5 py-2 text-left font-bold w-[18%]">
                    Tình hình / ghi chú
                  </th>
                </tr>
              </thead>
              <tbody>
                {filterMode === 'all_branches' ? (
                  activeBranches.map((branch) => {
                    const report = reportsForDate.find((r) => r.branchCode === branch.branchCode);
                    const actualTotal = report ? getActualTotalStudents(report) : 0;
                    const swTotal = report ? getSoftwareStudentCount(report) : 0;
                    const diff = swTotal - actualTotal;

                    return (
                      <tr
                        key={branch.branchCode}
                        className="group hover:bg-slate-50/80 transition-colors"
                      >
                        <td className="border border-slate-900 px-2.5 py-2 align-middle">
                          <div className="flex items-center justify-between gap-1">
                            <span>{branch.branchName}</span>
                            <button
                              type="button"
                              onClick={() => onSelectBranchToReport(branch.branchCode)}
                              className="no-print opacity-0 group-hover:opacity-100 focus:opacity-100 text-xs font-sans text-blue-800 hover:underline inline-flex items-center gap-0.5 cursor-pointer shrink-0"
                              title="Chỉnh sửa hoặc gửi báo cáo cho cơ sở này"
                            >
                              <Edit3 className="w-3 h-3" />
                              <span>{report ? 'Sửa' : 'Nhập'}</span>
                            </button>
                          </div>
                        </td>
                        <td className="border border-slate-900 px-2.5 py-2 text-center font-mono align-middle">
                          {report ? (
                            formatNumberVN(report.attendingCount)
                          ) : (
                            <span className="text-slate-400 text-xs font-sans italic">Chưa nộp</span>
                          )}
                        </td>
                        <td className="border border-slate-900 px-2.5 py-2 text-center font-mono align-middle">
                          {report ? (
                            formatNumberVN(report.absentCount)
                          ) : (
                            <span className="text-slate-400 text-xs font-sans italic">—</span>
                          )}
                        </td>
                        <td className="border border-slate-900 px-2.5 py-2 text-center font-mono font-semibold align-middle">
                          {report ? (
                            formatNumberVN(actualTotal)
                          ) : (
                            <span className="text-slate-400 text-xs font-sans italic">—</span>
                          )}
                        </td>
                        <td className="border border-slate-900 px-2.5 py-2 text-center font-mono font-semibold align-middle">
                          {report ? (
                            formatNumberVN(swTotal)
                          ) : (
                            <span className="text-slate-400 text-xs font-sans italic">—</span>
                          )}
                        </td>
                        <td className="border border-slate-900 px-2.5 py-2 text-center font-mono align-middle">
                          {report ? (
                            diff === 0 ? (
                              <span className="text-emerald-800">0</span>
                            ) : diff > 0 ? (
                              <span className="text-blue-800 font-semibold">
                                +{formatNumberVN(diff)}
                              </span>
                            ) : (
                              <span className="text-amber-800 font-semibold">
                                {formatNumberVN(diff)}
                              </span>
                            )
                          ) : (
                            <span className="text-slate-400 text-xs font-sans italic">—</span>
                          )}
                        </td>
                        <td className="border border-slate-900 px-2.5 py-2 align-middle text-sm">
                          {report ? (
                            report.softwareDeploymentNotes ||
                            'Đã đồng bộ sĩ số và điểm danh trên phần mềm.'
                          ) : (
                            <span className="text-slate-400 text-xs font-sans italic">—</span>
                          )}
                        </td>
                        <td className="border border-slate-900 px-2.5 py-2 align-middle text-sm">
                          {report ? (
                            report.generalNotes
                          ) : (
                            <button
                              type="button"
                              onClick={() => onSelectBranchToReport(branch.branchCode)}
                              className="no-print text-xs font-sans text-amber-800 hover:underline cursor-pointer"
                            >
                              Chưa gửi — Nhấn để nhập
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                ) : orderedSubmittedReports.length > 0 ? (
                  orderedSubmittedReports.map((report) => {
                    const actualTotal = getActualTotalStudents(report);
                    const swTotal = getSoftwareStudentCount(report);
                    const diff = swTotal - actualTotal;

                    return (
                      <tr key={report.id} className="group hover:bg-slate-50/80 transition-colors">
                        <td className="border border-slate-900 px-2.5 py-2 align-middle">
                          <div className="flex items-center justify-between gap-1">
                            <span>{report.branchName}</span>
                            <button
                              type="button"
                              onClick={() => onSelectBranchToReport(report.branchCode)}
                              className="no-print opacity-0 group-hover:opacity-100 focus:opacity-100 text-xs font-sans text-blue-800 hover:underline inline-flex items-center gap-0.5 cursor-pointer shrink-0"
                            >
                              <Edit3 className="w-3 h-3" />
                              <span>Sửa</span>
                            </button>
                          </div>
                        </td>
                        <td className="border border-slate-900 px-2.5 py-2 text-center font-mono align-middle">
                          {formatNumberVN(report.attendingCount)}
                        </td>
                        <td className="border border-slate-900 px-2.5 py-2 text-center font-mono align-middle">
                          {formatNumberVN(report.absentCount)}
                        </td>
                        <td className="border border-slate-900 px-2.5 py-2 text-center font-mono font-semibold align-middle">
                          {formatNumberVN(actualTotal)}
                        </td>
                        <td className="border border-slate-900 px-2.5 py-2 text-center font-mono font-semibold align-middle">
                          {formatNumberVN(swTotal)}
                        </td>
                        <td className="border border-slate-900 px-2.5 py-2 text-center font-mono align-middle">
                          {diff === 0 ? (
                            <span className="text-emerald-800">0</span>
                          ) : diff > 0 ? (
                            <span className="text-blue-800 font-semibold">
                              +{formatNumberVN(diff)}
                            </span>
                          ) : (
                            <span className="text-amber-800 font-semibold">
                              {formatNumberVN(diff)}
                            </span>
                          )}
                        </td>
                        <td className="border border-slate-900 px-2.5 py-2 align-middle text-sm">
                          {report.softwareDeploymentNotes ||
                            'Đã đồng bộ sĩ số và điểm danh trên phần mềm.'}
                        </td>
                        <td className="border border-slate-900 px-2.5 py-2 align-middle text-sm">
                          {report.generalNotes}
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td
                      colSpan={8}
                      className="border border-slate-900 px-4 py-8 text-center font-sans text-sm text-slate-500"
                    >
                      Chưa có cơ sở nào nộp báo cáo trong ngày {formattedDate}.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* SECTION III: TÌNH HÌNH TRIỂN KHAI PHẦN MỀM & ĐỐI SOÁT SỐ LƯỢNG HỌC SINH */}
        <div className="mb-5 sm:mb-6">
          <h2 className="text-sm sm:text-base font-bold text-slate-950 mb-1.5">
            III. TÌNH HÌNH TRIỂN KHAI PHẦN MỀM & ĐỐI SOÁT SỐ LƯỢNG HỌC SINH
          </h2>
          <p className="font-document text-sm sm:text-base text-slate-900 leading-relaxed">
            {sectionSoftwareText}
          </p>
        </div>

        {/* SECTION IV: VẤN ĐỀ CẦN XỬ LÝ / CHỈ ĐẠO */}
        <div className="mb-5 sm:mb-6">
          <h2 className="text-sm sm:text-base font-bold text-slate-950 mb-1.5">
            IV. VẤN ĐỀ CẦN XỬ LÝ / CHỈ ĐẠO
          </h2>
          <p className="font-document text-sm sm:text-base text-slate-900 leading-relaxed">
            {sectionIssuesText}
          </p>
        </div>

        {/* SECTION V: NHẬN ĐỊNH CHUNG */}
        <div>
          <h2 className="text-sm sm:text-base font-bold text-slate-950 mb-1.5">
            V. NHẬN ĐỊNH CHUNG
          </h2>
          <p className="font-document text-sm sm:text-base text-slate-900 leading-relaxed">
            {sectionAssessmentText}
          </p>
        </div>
      </div>
    </div>
  );
};
