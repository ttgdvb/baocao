import React, { useState } from 'react';
import { User } from 'firebase/auth';
import { doc, setDoc, serverTimestamp } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  AttendanceDailyRecord,
  AttendanceSnapshot,
  BranchConfig,
  CLASS_INCIDENT_STATUS_LABELS,
  ClassIncidentReport,
  DailyReport,
  ReconciliationEvaluation,
  SAMPLE_REPORTS_DATA,
  computeClassIncidentSummary,
  evaluateReconciliation,
  formatDateTimeVN,
  formatDateVN,
  formatNumberVN,
  formatSignedDiffVN,
  getActualTotalStudents,
  getClassIncidentCategoryLabel,
  getEffectiveIncidentStatus,
  getRecalculatedSnapshotMetrics,
  getTodayISO,
  hasAttendanceChangedSinceSnapshot,
} from '../types';
import {
  Printer,
  Copy,
  Check,
  Database,
  Edit3,
  PlusCircle,
  Download,
  RefreshCw,
  AlertTriangle,
  History,
} from 'lucide-react';

interface ExecutiveReportViewProps {
  user: User | null;
  selectedDate: string;
  onDateChange: (date: string) => void;
  branches: BranchConfig[];
  reportsForDate: DailyReport[];
  attendanceByBranch: Record<string, AttendanceDailyRecord>;
  isSyncingAll: boolean;
  onManualRefreshAttendance: () => void;
  onSelectBranchToReport: (branchCode: string) => void;
  onRequestLogin?: () => void;
}

type ExecutiveFilterMode =
  | 'all'
  | 'discrepancy'
  | 'incomplete_attendance'
  | 'unsubmitted'
  | 'sync_error';

interface BranchReconciliationRow {
  branch: BranchConfig;
  report: DailyReport | null;
  liveRecord: AttendanceDailyRecord | null;
  snapshot: AttendanceSnapshot | null;
  effectiveSoftware: AttendanceSnapshot | null;
  metricsSource: 'live' | 'stale_cache' | 'snapshot' | 'none';
  legacySoftwareTotal: number | null;
  evaluation: ReconciliationEvaluation;
  snapshotDiverged: boolean;
}

function formatUnmarkedDisplay(
  count: number,
  status?: 'known' | 'unknown'
): string {
  if (status === 'unknown') {
    return count > 0 ? `${formatNumberVN(count)}+ (Chưa XĐ)` : 'Chưa XĐ';
  }
  return formatNumberVN(count);
}

export const ExecutiveReportView: React.FC<ExecutiveReportViewProps> = ({
  user,
  selectedDate,
  onDateChange,
  branches,
  reportsForDate,
  attendanceByBranch,
  isSyncingAll,
  onManualRefreshAttendance,
  onSelectBranchToReport,
  onRequestLogin,
}) => {
  const [copied, setCopied] = useState(false);
  const [isSeeding, setIsSeeding] = useState(false);
  const [filterMode, setFilterMode] = useState<ExecutiveFilterMode>('all');
  const [viewSnapshotMode, setViewSnapshotMode] = useState<'snapshot' | 'latest'>('latest');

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

  // Build comprehensive reconciliation row per active branch (even if unsubmitted!)
  const allRows: BranchReconciliationRow[] = activeBranches.map((branch) => {
    const report = reportsForDate.find((r) => r.branchCode === branch.branchCode) || null;
    const rawLiveRecord = attendanceByBranch[branch.branchCode] || null;
    const liveRecord =
      rawLiveRecord &&
      rawLiveRecord.reportDate === selectedDate &&
      (!branch.attendanceBranchId ||
        rawLiveRecord.attendanceBranchId === branch.attendanceBranchId.trim())
        ? rawLiveRecord
        : null;
    const snapshot = report?.attendanceSnapshot || null;
    const snapshotDiverged = hasAttendanceChangedSinceSnapshot(snapshot, liveRecord);
    const preferLatest = viewSnapshotMode === 'latest';

    const evaluation = evaluateReconciliation({
      actualAttending: report ? report.attendingCount : null,
      actualAbsent: report ? report.absentCount : null,
      branch,
      liveAttendance: liveRecord,
      savedSnapshot: snapshot,
      connectionError: Boolean(
        liveRecord?.syncStatus === 'error' &&
          !(preferLatest ? liveRecord || snapshot : snapshot || liveRecord)
      ),
      preferLatest,
    });

    const chosenMetrics: AttendanceSnapshot | null = evaluation.effectiveMetrics;

    let metricsSource: BranchReconciliationRow['metricsSource'] = 'none';
    if (chosenMetrics) {
      if (chosenMetrics === liveRecord) {
        metricsSource =
          liveRecord.isStale ||
          liveRecord.dataSource === 'stale_cache' ||
          liveRecord.syncStatus === 'stale'
            ? 'stale_cache'
            : 'live';
      } else {
        metricsSource = 'snapshot';
      }
    }

    const legacySoftwareTotal =
      !chosenMetrics && report && typeof report.softwareStudentCount === 'number'
        ? report.softwareStudentCount
        : null;

    return {
      branch,
      report,
      liveRecord,
      snapshot,
      effectiveSoftware: chosenMetrics,
      metricsSource,
      legacySoftwareTotal,
      evaluation,
      snapshotDiverged,
    };
  });

  // Apply filter tabs (Section 7)
  const filteredRows = allRows.filter((row) => {
    if (filterMode === 'all') return true;
    if (filterMode === 'unsubmitted') return !row.report;
    if (filterMode === 'discrepancy') {
      if (row.evaluation.status === 'mismatched') return true;
      if (
        !row.effectiveSoftware &&
        row.report &&
        row.legacySoftwareTotal !== null &&
        row.legacySoftwareTotal !== getActualTotalStudents(row.report)
      ) {
        return true;
      }
      return false;
    }
    if (filterMode === 'incomplete_attendance') {
      return Boolean(
        row.effectiveSoftware &&
          (row.effectiveSoftware.unmarkedCount > 0 ||
            row.effectiveSoftware.unmarkedStatus === 'unknown')
      );
    }
    if (filterMode === 'sync_error') {
      return (
        row.evaluation.status === 'connection_error' ||
        row.evaluation.status === 'unlinked' ||
        Boolean(row.liveRecord?.isStale) ||
        row.liveRecord?.syncStatus === 'error'
      );
    }
    return true;
  });

  const countDiscrepancy = allRows.filter(
    (r) =>
      r.evaluation.status === 'mismatched' ||
      (!r.effectiveSoftware &&
        r.report &&
        r.legacySoftwareTotal !== null &&
        r.legacySoftwareTotal !== getActualTotalStudents(r.report))
  ).length;
  const countIncomplete = allRows.filter(
    (r) =>
      r.effectiveSoftware &&
      (r.effectiveSoftware.unmarkedCount > 0 || r.effectiveSoftware.unmarkedStatus === 'unknown')
  ).length;
  const countUnsubmitted = allRows.filter((r) => !r.report).length;
  const countSyncError = allRows.filter(
    (r) =>
      r.evaluation.status === 'connection_error' ||
      r.evaluation.status === 'unlinked' ||
      Boolean(r.liveRecord?.isStale) ||
      r.liveRecord?.syncStatus === 'error'
  ).length;
  const anyDivergedRow = allRows.some((r) => r.snapshotDiverged);
  const anySnapshotRow = allRows.some((r) => Boolean(r.snapshot));

  // System-wide totals across all rows
  const totalReportsCount = orderedSubmittedReports.length;
  const totalAttending = orderedSubmittedReports.reduce((sum, r) => sum + r.attendingCount, 0);
  const totalAbsent = orderedSubmittedReports.reduce((sum, r) => sum + r.absentCount, 0);
  const totalActualStudents = orderedSubmittedReports.reduce(
    (sum, r) => sum + getActualTotalStudents(r),
    0
  );

  // Software totals across branches that have software metrics (or legacy softwareStudentCount)
  let sumSwPresent = 0;
  let sumSwMakeup = 0;
  let sumSwSupplementary = 0;
  let sumSwAttending = 0;
  let sumSwAbsent = 0;
  let sumSwUnmarked = 0;
  let hasAnyUnknownUnmarked = false;
  let hasAnyRichSoftwareMetrics = false;
  let hasAnyLegacySoftwareTotal = false;

  for (const row of allRows) {
    if (row.effectiveSoftware) {
      hasAnyRichSoftwareMetrics = true;
      sumSwPresent += row.effectiveSoftware.present;
      sumSwMakeup += row.effectiveSoftware.makeup;
      sumSwSupplementary += row.effectiveSoftware.supplementary || 0;
      sumSwAttending += row.effectiveSoftware.totalAttending;
      sumSwAbsent += row.effectiveSoftware.absent;
      sumSwUnmarked += row.effectiveSoftware.unmarkedCount;
      if (row.effectiveSoftware.unmarkedStatus === 'unknown') {
        hasAnyUnknownUnmarked = true;
      }
    } else if (row.legacySoftwareTotal !== null) {
      hasAnyLegacySoftwareTotal = true;
    }
  }

  const hasAnySoftwareAtAll = hasAnyRichSoftwareMetrics || hasAnyLegacySoftwareTotal;

  const totalSoftwareStudents = allRows.reduce(
    (sum, r) =>
      sum +
      (r.effectiveSoftware
        ? r.effectiveSoftware.totalRecorded
        : r.legacySoftwareTotal ?? 0),
    0
  );

  // Compute system-wide discrepancies ONLY across branches that have BOTH submitted report AND software metrics
  const matchedRichRows = allRows.filter((r) => r.report && r.effectiveSoftware);
  const matchedAnyRows = allRows.filter(
    (r) => r.report && (r.effectiveSoftware || r.legacySoftwareTotal !== null)
  );

  const totalSoftwareDiff =
    matchedAnyRows.length > 0
      ? matchedAnyRows.reduce(
          (sum, r) =>
            sum +
            (r.effectiveSoftware
              ? r.effectiveSoftware.totalRecorded
              : r.legacySoftwareTotal ?? 0),
          0
        ) - matchedAnyRows.reduce((sum, r) => sum + getActualTotalStudents(r.report!), 0)
      : null;

  const totalAttendingDiff =
    matchedRichRows.length > 0
      ? matchedRichRows.reduce((sum, r) => sum + r.report!.attendingCount, 0) -
        matchedRichRows.reduce((sum, r) => sum + r.effectiveSoftware!.totalAttending, 0)
      : null;

  const totalAbsentDiff =
    matchedRichRows.length > 0
      ? matchedRichRows.reduce((sum, r) => sum + r.report!.absentCount, 0) -
        matchedRichRows.reduce((sum, r) => sum + r.effectiveSoftware!.absent, 0)
      : null;

  const formattedDate = formatDateVN(selectedDate);
  const paddedReportCount = String(totalReportsCount).padStart(2, '0');

  const highestAttendingReport =
    orderedSubmittedReports.length > 0
      ? [...orderedSubmittedReports].sort((a, b) => b.attendingCount - a.attendingCount)[0]
      : null;

  const discrepancyRows = allRows.filter(
    (r) =>
      r.report &&
      (r.evaluation.status === 'mismatched' ||
        (!r.effectiveSoftware &&
          r.legacySoftwareTotal !== null &&
          r.legacySoftwareTotal !== getActualTotalStudents(r.report)))
  );

  interface SoftwareBranchDetail {
    branchCode: string;
    branchName: string;
    items: Array<{ label: string; value: string }>;
  }

  const buildSoftwareSectionData = (): {
    introParagraphs: string[];
    discrepancyIntro: string | null;
    discrepancyDetails: SoftwareBranchDetail[];
    incompleteIntro: string | null;
    incompleteDetails: SoftwareBranchDetail[];
    copyLines: string[];
  } => {
    if (orderedSubmittedReports.length === 0 && !hasAnyRichSoftwareMetrics) {
      const msg = `Chưa có số liệu đối soát triển khai phần mềm trong ngày ${formattedDate}.`;
      return {
        introParagraphs: [msg],
        discrepancyIntro: null,
        discrepancyDetails: [],
        incompleteIntro: null,
        incompleteDetails: [],
        copyLines: [msg],
      };
    }

    const softwareBreakdownSuffix = hasAnyRichSoftwareMetrics
      ? ` (Học chính C: ${formatNumberVN(sumSwPresent)}, Học bù B: ${formatNumberVN(
          sumSwMakeup
        )}, Học tăng cường TC: ${formatNumberVN(sumSwSupplementary)}, Tổng đi học C+B+TC: ${formatNumberVN(
          sumSwAttending
        )}, Nghỉ PM: ${formatNumberVN(sumSwAbsent)}, Chưa điểm danh: ${formatUnmarkedDisplay(
          sumSwUnmarked,
          hasAnyUnknownUnmarked ? 'unknown' : 'known'
        )})`
      : '';

    const softwareCountText = hasAnySoftwareAtAll
      ? `${formatNumberVN(totalSoftwareStudents)} lượt học sinh${softwareBreakdownSuffix}`
      : 'chưa có dữ liệu đồng bộ';

    if (discrepancyRows.length === 0 && countIncomplete === 0) {
      const p1 = `Trong ngày ${formattedDate}, tổng số học sinh thực tế tại ${paddedReportCount} cơ sở đã gửi báo cáo là ${formatNumberVN(
        totalActualStudents
      )} lượt học sinh, số lượng ghi nhận trên phần mềm là ${softwareCountText}.`;
      const p2 = hasAnySoftwareAtAll
        ? 'Các cơ sở đã thực hiện cập nhật đầy đủ sĩ số và điểm danh trên phần mềm theo đúng quy định.'
        : 'Hệ thống đang chờ đồng bộ số liệu điểm danh tự động từ phần mềm.';
      return {
        introParagraphs: [p1, p2],
        discrepancyIntro: null,
        discrepancyDetails: [],
        incompleteIntro: null,
        incompleteDetails: [],
        copyLines: [p1, p2],
      };
    }

    const summaryLine = `Theo số liệu đối soát ngày ${formattedDate}, tổng số lượt học sinh thực tế (đi học + xin nghỉ) tại ${paddedReportCount} cơ sở đã nộp báo cáo là ${formatNumberVN(
      totalActualStudents
    )} lượt, tổng số lượt ghi nhận trên phần mềm là ${softwareCountText}.`;

    const discrepancyIntro =
      discrepancyRows.length > 0
        ? `Ghi nhận ${discrepancyRows.length} cơ sở có chênh lệch số liệu cần rà soát:`
        : 'Các cơ sở đã nộp báo cáo đều có số liệu khớp với phần mềm.';

    const discrepancyDetails: SoftwareBranchDetail[] = discrepancyRows.map((row) => {
      const r = row.report!;
      const items: Array<{ label: string; value: string }> = [];

      if (row.effectiveSoftware) {
        const attDiff = formatSignedDiffVN(row.evaluation.attendingDiff);
        const absDiff = formatSignedDiffVN(row.evaluation.absentDiff);
        const reason = r.discrepancyReason || r.softwareDeploymentNotes || 'Đang rà soát';

        items.push({
          label: 'Đi học (C+B+TC)',
          value: `Thực tế ${formatNumberVN(r.attendingCount)} — Phần mềm ${formatNumberVN(
            row.effectiveSoftware.totalAttending
          )} (C: ${formatNumberVN(row.effectiveSoftware.present)}, B: ${formatNumberVN(
            row.effectiveSoftware.makeup
          )}, TC: ${formatNumberVN(row.effectiveSoftware.supplementary)}) (lệch ${attDiff})`,
        });
        items.push({
          label: 'Xin nghỉ',
          value: `Thực tế ${formatNumberVN(r.absentCount)} — Phần mềm ${formatNumberVN(
            row.effectiveSoftware.absent
          )} (lệch ${absDiff})`,
        });
        if (
          row.effectiveSoftware.unmarkedCount > 0 ||
          row.effectiveSoftware.unmarkedStatus === 'unknown'
        ) {
          items.push({
            label: 'Chưa điểm danh',
            value:
              row.effectiveSoftware.unmarkedStatus === 'unknown' &&
              row.effectiveSoftware.unmarkedCount === 0
                ? 'Chưa xác định (thiếu dữ liệu expected/recorded)'
                : `${formatUnmarkedDisplay(
                    row.effectiveSoftware.unmarkedCount,
                    row.effectiveSoftware.unmarkedStatus
                  )} lượt`,
          });
        }
        items.push({
          label: 'Nguyên nhân',
          value: reason,
        });
        if (r.remediationPlan) {
          items.push({
            label: 'Hướng xử lý',
            value: r.remediationPlan,
          });
        }
      } else {
        const actual = getActualTotalStudents(r);
        const sw = row.legacySoftwareTotal ?? 0;
        const diff = sw - actual;
        items.push({
          label: 'Tổng sĩ số',
          value: `Thực tế ${formatNumberVN(actual)} HS — Phần mềm ${formatNumberVN(
            sw
          )} HS (lệch ${formatSignedDiffVN(diff)})`,
        });
        if (r.discrepancyReason || r.softwareDeploymentNotes) {
          items.push({
            label: r.discrepancyReason ? 'Nguyên nhân' : 'Ghi nhận',
            value: r.discrepancyReason || r.softwareDeploymentNotes || '',
          });
        }
        if (r.remediationPlan) {
          items.push({
            label: 'Hướng xử lý',
            value: r.remediationPlan,
          });
        }
      }

      return {
        branchCode: r.branchCode,
        branchName: r.branchName,
        items,
      };
    });

    const incompleteRows = allRows.filter(
      (r) =>
        r.effectiveSoftware &&
        (r.effectiveSoftware.unmarkedCount > 0 ||
          r.effectiveSoftware.unmarkedStatus === 'unknown') &&
        !discrepancyRows.some((d) => d.branch.branchCode === r.branch.branchCode)
    );

    const incompleteIntro =
      incompleteRows.length > 0
        ? `Lưu ý các cơ sở còn lượt chưa điểm danh trên phần mềm (${incompleteRows.length} cơ sở):`
        : null;

    const incompleteDetails: SoftwareBranchDetail[] = incompleteRows.map((row) => ({
      branchCode: row.branch.branchCode,
      branchName: row.branch.branchName,
      items: [
        {
          label: 'Chưa điểm danh',
          value:
            row.effectiveSoftware!.unmarkedStatus === 'unknown' &&
            row.effectiveSoftware!.unmarkedCount === 0
              ? 'Chưa xác định được đầy đủ số lượt chưa điểm danh trên phần mềm (thiếu dữ liệu expected/recorded từ hệ thống).'
              : `Còn ${formatUnmarkedDisplay(
                  row.effectiveSoftware!.unmarkedCount,
                  row.effectiveSoftware!.unmarkedStatus
                )} lượt chưa điểm danh trên phần mềm.`,
        },
      ],
    }));

    const copyLines: string[] = [summaryLine, discrepancyIntro];
    discrepancyDetails.forEach((detail) => {
      copyLines.push(`• Cơ sở ${detail.branchName}:`);
      detail.items.forEach((item) => {
        copyLines.push(`  - ${item.label}: ${item.value}`);
      });
    });
    if (incompleteIntro && incompleteDetails.length > 0) {
      copyLines.push(incompleteIntro);
      incompleteDetails.forEach((detail) => {
        copyLines.push(`• Cơ sở ${detail.branchName}:`);
        detail.items.forEach((item) => {
          copyLines.push(`  - ${item.label}: ${item.value}`);
        });
      });
    }

    return {
      introParagraphs: [summaryLine],
      discrepancyIntro,
      discrepancyDetails,
      incompleteIntro,
      incompleteDetails,
      copyLines,
    };
  };

  const buildIssuesSectionData = (): {
    introParagraph: string;
    branchDetails: Array<SoftwareBranchDetail & { isUrgent?: boolean }>;
    copyLines: string[];
  } => {
    if (orderedSubmittedReports.length === 0) {
      const msg = `Chưa có phiếu báo cáo nào được ghi nhận trong ngày ${formattedDate}.`;
      return {
        introParagraph: msg,
        branchDetails: [],
        copyLines: [msg],
      };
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
      const intro = `Theo các phiếu báo cáo ngày ${formattedDate}, các cơ sở không ghi nhận khó khăn hoặc đề xuất cần Ban lãnh đạo xử lý.`;
      const branchDetails: Array<SoftwareBranchDetail & { isUrgent?: boolean }> =
        specialNoteReports.map((r) => ({
          branchCode: r.branchCode,
          branchName: r.branchName,
          items: [
            {
              label: 'Ghi nhận trong ngày',
              value: r.issuesAndProposals,
            },
          ],
        }));

      const copyLines: string[] = [intro];
      branchDetails.forEach((detail) => {
        copyLines.push(`• Cơ sở ${detail.branchName}:`);
        detail.items.forEach((item) => {
          copyLines.push(`  - ${item.label}: ${item.value}`);
        });
      });

      return {
        introParagraph: intro,
        branchDetails,
        copyLines,
      };
    }

    const intro = `Theo các phiếu báo cáo ngày ${formattedDate}, ghi nhận ${urgentReports.length} cơ sở có vấn đề / đề xuất cần Ban lãnh đạo xem xét chỉ đạo:`;
    const branchDetails: Array<SoftwareBranchDetail & { isUrgent?: boolean }> = urgentReports.map(
      (r) => {
        const items: Array<{ label: string; value: string }> = [
          {
            label: 'Nội dung báo cáo / Đề xuất',
            value: r.issuesAndProposals,
          },
        ];
        if (r.hasUrgentIssue) {
          items.unshift({
            label: 'Mức độ',
            value: 'Cần Ban lãnh đạo xem xét, xử lý ưu tiên',
          });
        }
        if (r.remediationPlan) {
          items.push({
            label: 'Phương án đề xuất',
            value: r.remediationPlan,
          });
        }
        return {
          branchCode: r.branchCode,
          branchName: r.branchName,
          isUrgent: r.hasUrgentIssue,
          items,
        };
      }
    );

    const copyLines: string[] = [intro];
    branchDetails.forEach((detail) => {
      copyLines.push(`• Cơ sở ${detail.branchName}:`);
      detail.items.forEach((item) => {
        copyLines.push(`  - ${item.label}: ${item.value}`);
      });
    });

    return {
      introParagraph: intro,
      branchDetails,
      copyLines,
    };
  };

  const buildGeneralAssessmentParagraphs = (): string[] => {
    if (orderedSubmittedReports.length === 0) {
      return [
        `Trong ngày ${formattedDate}, hiện chưa có cơ sở nào gửi phiếu báo cáo lên hệ thống.`,
      ];
    }

    const highestPart = highestAttendingReport
      ? ` Cơ sở ${highestAttendingReport.branchName} có số học sinh đi học cao nhất với ${formatNumberVN(
          highestAttendingReport.attendingCount
        )} học sinh.`
      : '';

    const overviewParagraph = `Trong ngày ${formattedDate}, có ${paddedReportCount} cơ sở gửi báo cáo, ghi nhận ${formatNumberVN(
      totalAttending
    )} lượt học sinh đi học và ${formatNumberVN(totalAbsent)} lượt học sinh xin nghỉ.${highestPart}`;

    const tcNote =
      hasAnyRichSoftwareMetrics && sumSwSupplementary > 0
        ? ` (trong đó ghi nhận ${formatNumberVN(sumSwSupplementary)} lượt học tăng cường TC)`
        : '';

    const softwareSummaryParagraph =
      discrepancyRows.length === 0
        ? `Công tác triển khai phần mềm tại các cơ sở đạt đồng bộ giữa số lượt học sinh thực tế (${formatNumberVN(
            totalActualStudents
          )} lượt) và dữ liệu trên phần mềm${tcNote}.`
        : `Về công tác đối soát điểm danh phần mềm${tcNote}, hiện còn ${discrepancyRows.length} cơ sở đang rà soát điều chỉnh độ lệch số liệu.`;

    const abnormalTeacherReports = orderedSubmittedReports.filter(
      (r) =>
        r.teacherWorkNotes &&
        !r.teacherWorkNotes.toLowerCase().includes('không phát sinh') &&
        !r.teacherWorkNotes.toLowerCase().includes('bình thường') &&
        !r.teacherWorkNotes.toLowerCase().includes('ổn định')
    );

    const urgentReports = orderedSubmittedReports.filter((r) => r.hasUrgentIssue);

    const paragraphs: string[] = [overviewParagraph, softwareSummaryParagraph];

    if (abnormalTeacherReports.length === 0 && urgentReports.length === 0) {
      paragraphs.push(
        'Các cơ sở đều không ghi nhận phát sinh về tình hình giáo viên hoặc công việc trong ngày; không có khó khăn và đề xuất mới cần xử lý theo nội dung phiếu báo cáo.'
      );
      return paragraphs;
    }

    paragraphs.push('Tình hình giáo viên, công việc và đề xuất theo từng cơ sở cần lưu ý:');

    const highlightedBranches = orderedSubmittedReports.filter(
      (r) =>
        abnormalTeacherReports.some((a) => a.branchCode === r.branchCode) ||
        urgentReports.some((u) => u.branchCode === r.branchCode)
    );

    highlightedBranches.forEach((r) => {
      const hasTeacherNote = abnormalTeacherReports.some((a) => a.branchCode === r.branchCode);
      const isUrgent = urgentReports.some((u) => u.branchCode === r.branchCode);
      const parts: string[] = [];
      if (hasTeacherNote) {
        parts.push(`Giáo viên & công việc: ${r.teacherWorkNotes}`);
      }
      if (isUrgent) {
        parts.push(`Vấn đề / Đề xuất: ${r.issuesAndProposals}`);
      }
      paragraphs.push(`• Cơ sở ${r.branchName}: ${parts.join(' | ')}`);
    });

    if (urgentReports.length > 0) {
      paragraphs.push(
        `Tổng cộng có ${urgentReports.length} cơ sở có đề xuất/khó khăn cần Ban Giám Đốc cho ý kiến chỉ đạo.`
      );
    }

    return paragraphs;
  };

  const softwareSectionData = buildSoftwareSectionData();
  const issuesSectionData = buildIssuesSectionData();
  const sectionAssessmentParagraphs = buildGeneralAssessmentParagraphs();

  // Consolidated Class Status & Incident Reports across submitted branches
  interface BranchClassIncidentSection {
    branchCode: string;
    branchName: string;
    report: ClassIncidentReport;
    summary: ReturnType<typeof computeClassIncidentSummary>;
  }

  const branchClassIncidentSections: BranchClassIncidentSection[] = [];
  let sysIncNew = 0;
  let sysIncInProgress = 0;
  let sysIncOverdue = 0;
  let sysIncResolved = 0;
  let sysIncUrgent = 0;
  let sysSigSignedSum = 0;
  let sysSigTotalSum = 0;
  let sysSigDirectOnlyCount = 0;
  const sysSigRates: number[] = [];

  for (const r of orderedSubmittedReports) {
    const cir = r.classIncidentReport;
    if (!cir) continue;
    const hasContent =
      (cir.classRows && cir.classRows.length > 0) ||
      (cir.incidents && cir.incidents.length > 0) ||
      Boolean(cir.parentSignature) ||
      Boolean(cir.boardSupportRequests && cir.boardSupportRequests.trim() !== '');
    if (!hasContent) continue;

    const sum = computeClassIncidentSummary(cir.incidents || [], selectedDate);
    sysIncNew += sum.newCount;
    sysIncInProgress += sum.inProgressCount;
    sysIncOverdue += sum.overdueCount;
    sysIncResolved += sum.resolvedCount;
    sysIncUrgent += (cir.incidents || []).filter((i) => i.isUrgentEscalation).length;

    const ps = cir.parentSignature;
    if (ps) {
      if (
        typeof ps.signedCount === 'number' &&
        typeof ps.totalCount === 'number' &&
        ps.totalCount > 0
      ) {
        sysSigSignedSum += ps.signedCount;
        sysSigTotalSum += ps.totalCount;
        sysSigRates.push(
          Math.min(100, Math.max(0, Math.round((ps.signedCount / ps.totalCount) * 1000) / 10))
        );
      } else if (typeof ps.ratePercent === 'number') {
        sysSigDirectOnlyCount += 1;
        sysSigRates.push(ps.ratePercent);
      }
    }

    branchClassIncidentSections.push({
      branchCode: r.branchCode,
      branchName: r.branchName,
      report: cir,
      summary: sum,
    });
  }

  const totalSystemClassIncidents =
    sysIncNew + sysIncInProgress + sysIncOverdue + sysIncResolved;

  const systemSignatureRate: number | null =
    sysSigTotalSum > 0 && sysSigDirectOnlyCount === 0
      ? Math.round((sysSigSignedSum / sysSigTotalSum) * 1000) / 10
      : sysSigRates.length > 0
      ? Math.round((sysSigRates.reduce((a, b) => a + b, 0) / sysSigRates.length) * 10) / 10
      : null;

  const buildClassIncidentCopyLines = (): string[] => {
    if (branchClassIncidentSections.length === 0) {
      return [
        `Chưa có cơ sở nào ghi nhận tình hình chi tiết từng lớp hoặc sự vụ lớp học trong ngày ${formattedDate}.`,
      ];
    }

    const sigSummaryPart =
      systemSignatureRate !== null
        ? ` | Tỉ lệ chữ ký PH toàn hệ thống: ${systemSignatureRate}%${
            sysSigTotalSum > 0 && sysSigDirectOnlyCount === 0
              ? ` (${formatNumberVN(sysSigSignedSum)}/${formatNumberVN(sysSigTotalSum)})`
              : ''
          }`
        : '';

    const lines: string[] = [
      `Tổng hợp sự vụ toàn hệ thống: Mới: ${sysIncNew} | Đang xử lý: ${sysIncInProgress} | Quá hạn: ${sysIncOverdue} | Đã xong: ${sysIncResolved} (Tổng: ${totalSystemClassIncidents}${
        sysIncUrgent > 0 ? `, Khẩn 2h/An toàn: ${sysIncUrgent}` : ''
      })${sigSummaryPart}.`,
    ];

    for (const sec of branchClassIncidentSections) {
      const ps = sec.report.parentSignature;
      const psLabel =
        ps && typeof ps.ratePercent === 'number'
          ? `, Chữ ký PH: ${ps.ratePercent}%${
              typeof ps.signedCount === 'number' && typeof ps.totalCount === 'number'
                ? ` (${ps.signedCount}/${ps.totalCount})`
                : ''
            }`
          : '';
      lines.push(
        `• Cơ sở ${sec.branchName} [Mới: ${sec.summary.newCount}, Đang XL: ${sec.summary.inProgressCount}, Quá hạn: ${sec.summary.overdueCount}, Đã xong: ${sec.summary.resolvedCount}${psLabel}]:`
      );
      if (ps && (typeof ps.ratePercent === 'number' || ps.note)) {
        lines.push(
          `  Tỉ lệ chữ ký phụ huynh cả trung tâm: ${
            typeof ps.ratePercent === 'number' ? `${ps.ratePercent}%` : 'Chưa nhập %'
          }${
            typeof ps.signedCount === 'number' && typeof ps.totalCount === 'number'
              ? ` (${formatNumberVN(ps.signedCount)}/${formatNumberVN(ps.totalCount)})`
              : ''
          }${ps.note ? ` — Ghi chú: ${ps.note}` : ''}`
        );
      }
      if (sec.report.classRows.length > 0) {
        lines.push('  Tình hình các lớp:');
        for (const row of sec.report.classRows) {
          lines.push(
            `    - ${row.className} | Môn: ${row.subjectName} | GV: ${row.teacherName} | Sĩ số: ${row.attendingCount}/${row.totalStudents}${
              row.anomalyNote ? ` | Bất thường: ${row.anomalyNote}` : ''
            }`
          );
        }
      }
      if (sec.report.incidents.length > 0) {
        lines.push('  Sự vụ phát sinh:');
        sec.report.incidents.forEach((inc, idx) => {
          const effStatus = getEffectiveIncidentStatus(inc, selectedDate);
          const catLabel = getClassIncidentCategoryLabel(inc.category);
          const stLabel = CLASS_INCIDENT_STATUS_LABELS[effStatus];
          lines.push(
            `    ${idx + 1}. [${catLabel} | ${stLabel}${
              inc.isUrgentEscalation ? ' | KHẨN' : ''
            }] Lớp ${inc.className} - HS/Đối tượng: ${inc.studentName} (Lần thứ ${
              inc.occurrenceCount
            }): ${inc.issueDescription}`
          );
          if (inc.actionsTaken) {
            lines.push(`       Đã xử lý: ${inc.actionsTaken}`);
          }
          if (inc.parentFeedback) {
            lines.push(`       Phản hồi PH: ${inc.parentFeedback}`);
          }
          lines.push(`       Đề xuất phương án xử lý: ${inc.proposedPlan}`);
          lines.push(
            `       Người thực hiện: ${inc.owner} | Hạn: ${formatDateVN(inc.dueDate)}`
          );
          if (effStatus === 'overdue' || inc.overdueReason || inc.alternativePlan) {
            if (inc.overdueReason) {
              lines.push(`       Lý do quá hạn: ${inc.overdueReason}`);
            }
            if (inc.alternativePlan) {
              lines.push(`       Đề xuất phương án khác: ${inc.alternativePlan}`);
            }
          }
        });
      }
      if (sec.report.boardSupportRequests?.trim()) {
        lines.push(
          `  Việc cần BGĐ quyết định/hỗ trợ: ${sec.report.boardSupportRequests.trim()}`
        );
      }
    }

    return lines;
  };

  const handleSeedSampleForSelectedDate = async () => {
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
          authorUid: user?.uid || `reporter-${sample.branchCode}`,
          authorName: user?.displayName || `Quản lý ${sample.branchName}`,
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
      'BÁO CÁO TỔNG HỢP TÌNH HÌNH HOẠT ĐỘNG & ĐỐI SOÁT ĐIỂM DANH CÁC CƠ SỞ',
      `NGÀY ${formattedDate}`,
      '',
      'I. TÌNH HÌNH CHUNG',
      `Có ${paddedReportCount} phiếu báo cáo theo ngày báo cáo ${formattedDate}. Tổng số lượt học sinh đi học thực tế là ${formatNumberVN(
        totalAttending
      )} và học sinh xin nghỉ là ${formatNumberVN(
        totalAbsent
      )} (tổng lượt thực tế: ${formatNumberVN(
        totalActualStudents
      )}, số lượt ghi nhận trên phần mềm: ${
        hasAnySoftwareAtAll ? formatNumberVN(totalSoftwareStudents) : 'Chưa có dữ liệu'
      }${
        hasAnyRichSoftwareMetrics
          ? ` — gồm Học chính C: ${formatNumberVN(sumSwPresent)}, Học bù B: ${formatNumberVN(
              sumSwMakeup
            )}, Tăng cường TC: ${formatNumberVN(sumSwSupplementary)}, Nghỉ PM: ${formatNumberVN(
              sumSwAbsent
            )}, Chưa ĐD: ${formatUnmarkedDisplay(
              sumSwUnmarked,
              hasAnyUnknownUnmarked ? 'unknown' : 'known'
            )}`
          : ''
      }).`,
      '',
      'II. BẢNG ĐỐI SOÁT CHI TIẾT THEO CƠ SỞ',
      ...allRows.map((row) => {
        const r = row.report;
        const sw = row.effectiveSoftware;
        const attActual = r ? formatNumberVN(r.attendingCount) : 'Chưa gửi';
        const absActual = r ? formatNumberVN(r.absentCount) : 'Chưa gửi';
        const cStr = sw ? formatNumberVN(sw.present) : '—';
        const bStr = sw ? formatNumberVN(sw.makeup) : '—';
        const tcStr = sw ? formatNumberVN(sw.supplementary) : '—';
        const cbTcStr = sw
          ? formatNumberVN(sw.totalAttending)
          : row.legacySoftwareTotal !== null
          ? formatNumberVN(row.legacySoftwareTotal)
          : '—';
        const absSwStr = sw ? formatNumberVN(sw.absent) : '—';
        const unmarkedStr = sw
          ? formatUnmarkedDisplay(sw.unmarkedCount, sw.unmarkedStatus)
          : '—';
        const attDiffStr = formatSignedDiffVN(row.evaluation.attendingDiff);
        const absDiffStr = formatSignedDiffVN(row.evaluation.absentDiff);
        const reasonStr =
          r?.discrepancyReason || r?.softwareDeploymentNotes || r?.generalNotes || '—';

        return `• ${row.branch.branchName} [${
          r ? 'Đã gửi' : 'Chưa gửi'
        } | ${row.evaluation.statusLabel}]: Đi học TT ${attActual} | Nghỉ TT ${absActual} | PM (Học chính C: ${cStr}, Học bù B: ${bStr}, Học tăng cường TC: ${tcStr}, Tổng C+B+TC: ${cbTcStr}, Nghỉ: ${absSwStr}, Chưa ĐD: ${unmarkedStr}) | Lệch đi học: ${attDiffStr} | Lệch nghỉ: ${absDiffStr} | Nguyên nhân/Ghi chú: ${reasonStr}`;
      }),
      '',
      'III. TÌNH HÌNH TRIỂN KHAI PHẦN MỀM & ĐỐI SOÁT SỐ LIỆU HỌC SINH',
      ...softwareSectionData.copyLines,
      '',
      'IV. VẤN ĐỀ CẦN XỬ LÝ / CHỈ ĐẠO',
      ...issuesSectionData.copyLines,
      '',
      'V. BÁO CÁO TÌNH HÌNH LỚP HỌC & SỰ VỤ CÁC CƠ SỞ',
      ...buildClassIncidentCopyLines(),
      '',
      'VI. NHẬN ĐỊNH CHUNG',
      ...sectionAssessmentParagraphs,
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
      'Tên cơ sở',
      'Đi học thực tế',
      'Nghỉ thực tế',
      'Học chính (C) trên phần mềm',
      'Học bù (B) trên phần mềm',
      'Học tăng cường (TC) trên phần mềm',
      'Tổng đi học (C+B+TC)',
      'Nghỉ trên phần mềm',
      'Chưa điểm danh',
      'Chênh lệch đi học (TT - PM)',
      'Chênh lệch nghỉ (TT - PM)',
      'Nguyên nhân chênh lệch',
      'Phương án xử lý',
      'Trạng thái đồng bộ',
      'Trạng thái gửi báo cáo',
      'Tình hình / Ghi chú',
    ];
    const rows = allRows.map((row) => {
      const r = row.report;
      const sw = row.effectiveSoftware;
      const reason = r?.discrepancyReason || r?.softwareDeploymentNotes || '';
      const plan = r?.remediationPlan || '';
      const notes = r?.generalNotes || '';
      return [
        formattedDate,
        `"${row.branch.branchName.replace(/"/g, '""')}"`,
        r ? String(r.attendingCount) : '',
        r ? String(r.absentCount) : '',
        sw ? String(sw.present) : '',
        sw ? String(sw.makeup) : '',
        sw ? String(sw.supplementary) : '',
        sw ? String(sw.totalAttending) : row.legacySoftwareTotal !== null ? String(row.legacySoftwareTotal) : '',
        sw ? String(sw.absent) : '',
        sw ? formatUnmarkedDisplay(sw.unmarkedCount, sw.unmarkedStatus) : '',
        row.evaluation.attendingDiff !== null ? String(row.evaluation.attendingDiff) : '',
        row.evaluation.absentDiff !== null ? String(row.evaluation.absentDiff) : '',
        `"${reason.replace(/"/g, '""')}"`,
        `"${plan.replace(/"/g, '""')}"`,
        `"${row.evaluation.statusLabel.replace(/"/g, '""')}"`,
        r ? 'Đã gửi báo cáo' : 'Chưa gửi báo cáo',
        `"${notes.replace(/"/g, '""')}"`,
      ];
    });

    const csvContent =
      '\uFEFF' + [headers.join(','), ...rows.map((row) => row.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `Doi_soat_Viet_Bac_${selectedDate}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const missingBranches = activeBranches.filter(
    (b) => !reportsForDate.some((r) => r.branchCode === b.branchCode)
  );
  const todayISO = getTodayISO();

  const renderSyncBadge = (row: BranchReconciliationRow) => {
    const st = row.evaluation.status;
    if (st === 'matched') {
      return (
        <span className="inline-block text-[11px] font-sans font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded px-1.5 py-0.5 whitespace-nowrap">
          Số liệu khớp
        </span>
      );
    }
    if (st === 'mismatched') {
      return (
        <span className="inline-block text-[11px] font-sans font-semibold text-amber-900 bg-amber-50 border border-amber-300 rounded px-1.5 py-0.5 whitespace-nowrap">
          Số liệu chênh lệch
        </span>
      );
    }
    if (st === 'incomplete_attendance') {
      const label =
        row.effectiveSoftware?.unmarkedStatus === 'unknown' &&
        row.effectiveSoftware.unmarkedCount === 0
          ? 'Chưa XĐ số chưa ĐD'
          : 'Chưa hoàn thành ĐD';
      return (
        <span className="inline-block text-[11px] font-sans font-semibold text-blue-900 bg-blue-50 border border-blue-200 rounded px-1.5 py-0.5 whitespace-nowrap">
          {label}
        </span>
      );
    }
    if (st === 'unlinked') {
      return (
        <span className="inline-block text-[11px] font-sans font-medium text-slate-600 bg-slate-100 border border-slate-200 rounded px-1.5 py-0.5 whitespace-nowrap">
          Chưa liên kết cơ sở
        </span>
      );
    }
    if (st === 'connection_error') {
      return (
        <span className="inline-block text-[11px] font-sans font-semibold text-red-800 bg-red-50 border border-red-200 rounded px-1.5 py-0.5 whitespace-nowrap">
          Lỗi kết nối
        </span>
      );
    }
    // Check legacy report fallback
    if (row.report && row.legacySoftwareTotal !== null) {
      const legacyDiff = row.legacySoftwareTotal - getActualTotalStudents(row.report);
      return legacyDiff === 0 ? (
        <span className="inline-block text-[11px] font-sans font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded px-1.5 py-0.5 whitespace-nowrap">
          Số liệu khớp (Lịch sử)
        </span>
      ) : (
        <span className="inline-block text-[11px] font-sans font-semibold text-amber-900 bg-amber-50 border border-amber-300 rounded px-1.5 py-0.5 whitespace-nowrap">
          Số liệu chênh lệch
        </span>
      );
    }
    return (
      <span className="inline-block text-[11px] font-sans font-medium text-slate-600 bg-slate-100 border border-slate-200 rounded px-1.5 py-0.5 whitespace-nowrap">
        Dữ liệu chưa cập nhật
      </span>
    );
  };

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Control Toolbar (Hidden when printing) */}
      <div className="no-print bg-white border border-slate-200 rounded-xl p-3.5 sm:p-4 space-y-3.5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <div>
              <label className="block text-xs text-slate-500 mb-1">
                Chọn ngày báo cáo thực tế
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="date"
                  value={selectedDate}
                  onChange={(e) => onDateChange(e.target.value)}
                  className="min-h-[40px] text-sm font-mono font-medium border border-slate-300 rounded-lg px-3 py-1.5 bg-white text-slate-900 focus:outline-none focus:border-blue-800"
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
                <button
                  type="button"
                  onClick={onManualRefreshAttendance}
                  disabled={isSyncingAll}
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-950 bg-blue-50 hover:bg-blue-100 border border-blue-200 disabled:opacity-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isSyncingAll ? 'animate-spin' : ''}`} />
                  <span>{isSyncingAll ? 'Đang đồng bộ...' : 'Đồng bộ điểm danh'}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Action buttons */}
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleSeedSampleForSelectedDate}
              disabled={isSeeding}
              className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Database className="w-3.5 h-3.5 text-slate-600 shrink-0" />
              <span className="truncate">
                {isSeeding ? 'Đang nạp...' : 'Nạp số liệu mẫu'}
              </span>
            </button>

            <button
              type="button"
              onClick={handleExportCSV}
              className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Xuất Excel</span>
            </button>

            <button
              type="button"
              onClick={handleCopyPlainTextReport}
              className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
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
              className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-900 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Printer className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">In / Xuất PDF</span>
            </button>
          </div>
        </div>

        {/* Section 7: 5 Filter Tabs */}
        <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-slate-500 mr-1">Bộ lọc đối soát:</span>
            <button
              type="button"
              onClick={() => setFilterMode('all')}
              className={`min-h-[32px] px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                filterMode === 'all'
                  ? 'bg-blue-900 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              Tất cả ({allRows.length})
            </button>
            <button
              type="button"
              onClick={() => setFilterMode('discrepancy')}
              className={`min-h-[32px] px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                filterMode === 'discrepancy'
                  ? 'bg-amber-800 text-white'
                  : 'bg-amber-50 text-amber-900 hover:bg-amber-100'
              }`}
            >
              Có chênh lệch ({countDiscrepancy})
            </button>
            <button
              type="button"
              onClick={() => setFilterMode('incomplete_attendance')}
              className={`min-h-[32px] px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                filterMode === 'incomplete_attendance'
                  ? 'bg-blue-800 text-white'
                  : 'bg-blue-50 text-blue-900 hover:bg-blue-100'
              }`}
            >
              Chưa điểm danh đầy đủ ({countIncomplete})
            </button>
            <button
              type="button"
              onClick={() => setFilterMode('unsubmitted')}
              className={`min-h-[32px] px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                filterMode === 'unsubmitted'
                  ? 'bg-slate-800 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              Chưa gửi báo cáo ({countUnsubmitted})
            </button>
            <button
              type="button"
              onClick={() => setFilterMode('sync_error')}
              className={`min-h-[32px] px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                filterMode === 'sync_error'
                  ? 'bg-red-800 text-white'
                  : 'bg-red-50 text-red-900 hover:bg-red-100'
              }`}
            >
              Lỗi đồng bộ / Chưa liên kết ({countSyncError})
            </button>
          </div>

          {(anyDivergedRow || anySnapshotRow) && (
            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-lg text-xs">
              <button
                type="button"
                onClick={() => setViewSnapshotMode('latest')}
                className={`px-2 py-1 rounded font-medium cursor-pointer ${
                  viewSnapshotMode === 'latest'
                    ? 'bg-white text-blue-950 shadow-2xs'
                    : 'text-slate-700'
                }`}
              >
                Số liệu PM mới nhất
              </button>
              <button
                type="button"
                onClick={() => setViewSnapshotMode('snapshot')}
                className={`px-2 py-1 rounded font-medium cursor-pointer ${
                  viewSnapshotMode === 'snapshot'
                    ? 'bg-white text-amber-950 shadow-2xs'
                    : 'text-slate-700'
                }`}
              >
                Số liệu lúc gửi phiếu
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Section 9: Post-submission attendance change alert banner */}
      {anyDivergedRow && (
        <div className="no-print bg-amber-50 border border-amber-300 rounded-xl px-3.5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs text-amber-950">
          <div className="flex items-start gap-2">
            <History className="w-4 h-4 text-amber-800 shrink-0 mt-0.5" />
            <div>
              <strong>Cảnh báo thay đổi dữ liệu sau khi gửi báo cáo:</strong> Có cơ sở phát sinh cập nhật điểm danh mới trên phần mềm sau thời điểm Quản lý gửi phiếu báo cáo. Bạn có thể chuyển đổi xem giữa <strong>"Số liệu lúc gửi phiếu"</strong> (không ghi đè bản ghi lịch sử) và <strong>"Số liệu PM mới nhất"</strong>.
            </div>
          </div>
        </div>
      )}

      {/* Missing branches prompt banner */}
      {missingBranches.length > 0 && (
        <div className="no-print bg-amber-50/90 border border-amber-200 rounded-xl px-3.5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="text-xs text-amber-950 leading-relaxed">
            <span className="font-semibold">
              Còn {missingBranches.length}/{activeBranches.length} cơ sở chưa gửi báo cáo ngày{' '}
              {formattedDate}:
            </span>{' '}
            {missingBranches.map((b) => b.branchName).join(', ')}. (Số liệu điểm danh tự động vẫn được hiển thị trực tiếp bên dưới nếu cơ sở đã liên kết).
          </div>
          <button
            type="button"
            onClick={() => onSelectBranchToReport(missingBranches[0].branchCode)}
            className="min-h-[38px] w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-950 bg-amber-200/80 hover:bg-amber-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <PlusCircle className="w-3.5 h-3.5" />
            <span>Nhập báo cáo cho {missingBranches[0].branchName}</span>
          </button>
        </div>
      )}

      {/* OFFICIAL VIET BAC DOCUMENT SHEET */}
      <div className="bg-white border border-slate-300 rounded-xl p-4 sm:p-8 lg:p-10 max-w-6xl mx-auto shadow-2xs print:border-0 print:p-0 print:shadow-none">
        {/* Document Header */}
        <div className="text-center font-document text-slate-950 mb-6 sm:mb-8 space-y-1">
          <div className="text-sm sm:text-lg font-bold tracking-tight">
            HỆ THỐNG GIÁO DỤC CHẤT LƯỢNG CAO VIỆT BẮC
          </div>
          <div className="text-base sm:text-xl font-bold tracking-tight">
            BÁO CÁO TỔNG HỢP TÌNH HÌNH HOẠT ĐỘNG CÁC CƠ SỞ
          </div>
          <div className="text-sm sm:text-lg font-bold">NGÀY {formattedDate}</div>
        </div>

        {/* SECTION I: TÌNH HÌNH CHUNG */}
        <div className="mb-6 sm:mb-7">
          <h2 className="text-sm sm:text-base font-bold text-slate-950 mb-2">
            I. TÌNH HÌNH CHUNG
          </h2>
          <p className="font-document text-sm sm:text-base text-slate-900 leading-relaxed mb-4">
            Có <span className="font-mono font-semibold">{paddedReportCount}</span> phiếu báo cáo
            theo ngày báo cáo <span className="font-mono">{formattedDate}</span>. Theo số liệu ghi
            nhận trong các phiếu, tổng số lượt học sinh đi học thực tế là{' '}
            <span className="font-mono font-semibold">{formatNumberVN(totalAttending)}</span> và học
            sinh xin nghỉ là{' '}
            <span className="font-mono font-semibold">{formatNumberVN(totalAbsent)}</span> (tổng
            lượt thực tế là{' '}
            <span className="font-mono font-semibold">{formatNumberVN(totalActualStudents)}</span>,
            tổng số lượt ghi nhận trên phần mềm là{' '}
            <span className="font-mono font-semibold">
              {hasAnySoftwareAtAll ? formatNumberVN(totalSoftwareStudents) : '—'}
            </span>
            ). Số liệu được tổng hợp theo đúng cột “NGÀY BÁO CÁO”.
          </p>

          {/* Mobile 2x3 Grid for Section I */}
          <div className="sm:hidden print:hidden grid grid-cols-2 gap-2 font-document">
            <div className="border border-slate-900 p-2.5 text-center">
              <div className="text-[11px] font-bold text-slate-700">SỐ PHIẾU BÁO CÁO</div>
              <div className="font-mono font-bold text-base text-slate-950 mt-0.5">
                {paddedReportCount}
              </div>
            </div>
            <div className="border border-slate-900 p-2.5 text-center">
              <div className="text-[11px] font-bold text-slate-700">ĐI HỌC THỰC TẾ</div>
              <div className="font-mono font-bold text-base text-slate-950 mt-0.5">
                {formatNumberVN(totalAttending)}
              </div>
            </div>
            <div className="border border-slate-900 p-2.5 text-center">
              <div className="text-[11px] font-bold text-slate-700">XIN NGHỈ THỰC TẾ</div>
              <div className="font-mono font-bold text-base text-slate-950 mt-0.5">
                {formatNumberVN(totalAbsent)}
              </div>
            </div>
            <div className="border border-slate-900 p-2.5 text-center">
              <div className="text-[11px] font-bold text-slate-700">ĐI HỌC PM (C+B+TC)</div>
              <div className="font-mono font-bold text-base text-slate-950 mt-0.5">
                {hasAnyRichSoftwareMetrics
                  ? formatNumberVN(sumSwAttending)
                  : hasAnySoftwareAtAll
                  ? formatNumberVN(totalSoftwareStudents)
                  : '—'}
              </div>
              {hasAnyRichSoftwareMetrics && (
                <div className="font-sans text-[10px] text-slate-600 mt-0.5">
                  C: {formatNumberVN(sumSwPresent)} · B: {formatNumberVN(sumSwMakeup)} · TC:{' '}
                  {formatNumberVN(sumSwSupplementary)}
                </div>
              )}
            </div>
            <div className="border border-slate-900 p-2.5 text-center">
              <div className="text-[11px] font-bold text-slate-700">NGHỈ TRÊN PM</div>
              <div className="font-mono font-bold text-base text-slate-950 mt-0.5">
                {hasAnyRichSoftwareMetrics ? formatNumberVN(sumSwAbsent) : '—'}
              </div>
            </div>
            <div className="border border-slate-900 p-2.5 text-center">
              <div className="text-[11px] font-bold text-slate-700">CHƯA ĐIỂM DANH</div>
              <div className="font-mono font-bold text-base text-slate-950 mt-0.5">
                {hasAnyRichSoftwareMetrics
                  ? formatUnmarkedDisplay(
                      sumSwUnmarked,
                      hasAnyUnknownUnmarked ? 'unknown' : 'known'
                    )
                  : '—'}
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
                    HỌC SINH ĐI HỌC (TT)
                  </th>
                  <th className="border border-slate-900 px-3 py-2 text-center font-bold">
                    HỌC SINH XIN NGHỈ (TT)
                  </th>
                  <th className="border border-slate-900 px-3 py-2 text-center font-bold">
                    TỔNG C+B+TC TRÊN PM
                  </th>
                  <th className="border border-slate-900 px-3 py-2 text-center font-bold">
                    SỐ NGHỈ TRÊN PM
                  </th>
                  <th className="border border-slate-900 px-3 py-2 text-center font-bold">
                    CHƯA ĐIỂM DANH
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
                  <td className="border border-slate-900 px-3 py-2.5 text-center font-mono font-bold text-sm">
                    {hasAnyRichSoftwareMetrics ? (
                      <div>
                        <div className="text-base">{formatNumberVN(sumSwAttending)}</div>
                        <div className="font-sans text-[11px] font-normal text-slate-700 mt-0.5">
                          C: {formatNumberVN(sumSwPresent)} | B: {formatNumberVN(sumSwMakeup)} | TC:{' '}
                          {formatNumberVN(sumSwSupplementary)}
                        </div>
                      </div>
                    ) : hasAnySoftwareAtAll ? (
                      formatNumberVN(totalSoftwareStudents)
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="border border-slate-900 px-3 py-2.5 text-center font-mono font-bold text-base">
                    {hasAnyRichSoftwareMetrics ? formatNumberVN(sumSwAbsent) : '—'}
                  </td>
                  <td className="border border-slate-900 px-3 py-2.5 text-center font-mono font-bold text-base">
                    {hasAnyRichSoftwareMetrics
                      ? formatUnmarkedDisplay(
                          sumSwUnmarked,
                          hasAnyUnknownUnmarked ? 'unknown' : 'known'
                        )
                      : '—'}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        {/* SECTION II: BẢNG ĐỐI SOÁT THEO CƠ SỞ (14 Columns) */}
        <div className="mb-6 sm:mb-7">
          <h2 className="text-sm sm:text-base font-bold text-slate-950 mb-2.5">
            II. TỔNG HỢP THEO CƠ SỞ & ĐỐI SOÁT SỐ LIỆU ĐIỂM DANH
          </h2>

          {/* Mobile Stacked Cards for Section II */}
          <div className="md:hidden print:hidden space-y-2.5 font-document">
            {filteredRows.length === 0 ? (
              <div className="border border-slate-900 rounded-lg p-6 text-center font-sans text-sm text-slate-500">
                Không có cơ sở nào khớp với bộ lọc đang chọn.
              </div>
            ) : (
              filteredRows.map((row) => {
                const { branch, report, effectiveSoftware: sw, evaluation } = row;
                return (
                  <div
                    key={branch.branchCode}
                    className="border border-slate-900 rounded-lg p-3 bg-white space-y-2.5"
                  >
                    <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                      <div>
                        <div className="font-bold text-base text-slate-950">
                          Cơ sở {branch.branchName}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 mt-1">
                          {renderSyncBadge(row)}
                          <span
                            className={`text-[11px] font-sans font-medium px-1.5 py-0.5 rounded ${
                              report
                                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                : 'bg-amber-50 text-amber-800 border border-amber-200'
                            }`}
                          >
                            {report ? 'Đã gửi báo cáo' : 'Chưa gửi báo cáo'}
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onSelectBranchToReport(branch.branchCode)}
                        className="font-sans text-xs font-medium text-blue-900 bg-blue-50 px-2.5 py-1 rounded-md inline-flex items-center gap-1 cursor-pointer shrink-0"
                      >
                        <Edit3 className="w-3 h-3" />
                        <span>{report ? 'Sửa phiếu' : 'Nhập phiếu'}</span>
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs font-sans">
                      <div className="bg-slate-50 border border-slate-200 rounded p-2">
                        <div className="text-[11px] font-semibold text-slate-600 mb-1">
                          Thực tế Quản lý báo cáo
                        </div>
                        <div className="font-mono">
                          Đi học:{' '}
                          <strong>
                            {report ? formatNumberVN(report.attendingCount) : 'Chưa gửi'}
                          </strong>
                        </div>
                        <div className="font-mono">
                          Nghỉ:{' '}
                          <strong>
                            {report ? formatNumberVN(report.absentCount) : 'Chưa gửi'}
                          </strong>
                        </div>
                      </div>

                      <div className="bg-blue-50/50 border border-blue-200/70 rounded p-2">
                        <div className="text-[11px] font-semibold text-blue-900 mb-1">
                          Tự động trên Phần mềm
                        </div>
                        {sw ? (
                          <>
                            <div className="font-mono">
                              C+B+TC: <strong>{formatNumberVN(sw.totalAttending)}</strong>
                            </div>
                            <div className="font-mono text-[11px] text-slate-700">
                              C: {sw.present} · B: {sw.makeup} · TC: {sw.supplementary}
                            </div>
                            <div className="font-mono">
                              Nghỉ: <strong>{formatNumberVN(sw.absent)}</strong> · Chưa ĐD:{' '}
                              <strong>
                                {formatUnmarkedDisplay(sw.unmarkedCount, sw.unmarkedStatus)}
                              </strong>
                            </div>
                            {row.metricsSource === 'stale_cache' && (
                              <div className="text-[10px] text-amber-800 mt-0.5">
                                Nguồn: Cache cũ (lỗi kết nối)
                              </div>
                            )}
                            {viewSnapshotMode === 'latest' && row.metricsSource === 'snapshot' && (
                              <div className="text-[10px] text-slate-500 mt-0.5">
                                Nguồn: Bản chụp lúc gửi (chưa có API mới)
                              </div>
                            )}
                          </>
                        ) : row.legacySoftwareTotal !== null ? (
                          <div className="font-mono">
                            Tổng PM: <strong>{formatNumberVN(row.legacySoftwareTotal)}</strong>
                          </div>
                        ) : (
                          <div className="text-slate-500">Chưa có dữ liệu đồng bộ</div>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs font-sans bg-slate-50 p-2 rounded border border-slate-200/80">
                      <div>
                        Chênh lệch đi học:{' '}
                        <strong className="font-mono">
                          {formatSignedDiffVN(evaluation.attendingDiff)}
                        </strong>
                      </div>
                      <div>
                        Chênh lệch nghỉ:{' '}
                        <strong className="font-mono">
                          {formatSignedDiffVN(evaluation.absentDiff)}
                        </strong>
                      </div>
                    </div>

                    {(report?.discrepancyReason ||
                      report?.remediationPlan ||
                      report?.generalNotes) && (
                      <div className="text-xs space-y-1 pt-0.5">
                        {report.discrepancyReason && (
                          <div>
                            <span className="font-bold">Nguyên nhân lệch:</span>{' '}
                            {report.discrepancyReason}
                            {report.remediationPlan ? ` (Xử lý: ${report.remediationPlan})` : ''}
                          </div>
                        )}
                        <div>
                          <span className="font-bold">Ghi chú:</span> {report.generalNotes}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Desktop & Print 14-Column Reconciliation Table for Section II */}
          <div className="hidden md:block print:block overflow-x-auto">
            <table className="w-full border-collapse border border-slate-900 font-document text-xs print:text-[10.5px]">
              <thead>
                <tr className="bg-slate-100/90 text-slate-950">
                  <th className="border border-slate-900 px-1.5 py-2 text-left font-bold">
                    Tên cơ sở
                  </th>
                  <th className="border border-slate-900 px-1.5 py-2 text-center font-bold">
                    Đi học TT
                  </th>
                  <th className="border border-slate-900 px-1.5 py-2 text-center font-bold">
                    Nghỉ TT
                  </th>
                  <th className="border border-slate-900 px-1.5 py-2 text-center font-bold bg-blue-50/50">
                    Học chính (C)
                  </th>
                  <th className="border border-slate-900 px-1.5 py-2 text-center font-bold bg-blue-50/50">
                    Học bù (B)
                  </th>
                  <th className="border border-slate-900 px-1.5 py-2 text-center font-bold bg-blue-50/50">
                    Học tăng cường (TC)
                  </th>
                  <th className="border border-slate-900 px-1.5 py-2 text-center font-bold bg-blue-50/80">
                    Tổng đi học (C+B+TC)
                  </th>
                  <th className="border border-slate-900 px-1.5 py-2 text-center font-bold bg-blue-50/50">
                    Nghỉ (PM)
                  </th>
                  <th className="border border-slate-900 px-1.5 py-2 text-center font-bold bg-blue-50/50">
                    Chưa ĐD
                  </th>
                  <th className="border border-slate-900 px-1.5 py-2 text-center font-bold">
                    Lệch đi học
                  </th>
                  <th className="border border-slate-900 px-1.5 py-2 text-center font-bold">
                    Lệch nghỉ
                  </th>
                  <th className="border border-slate-900 px-2 py-2 text-left font-bold min-w-[140px]">
                    Nguyên nhân chênh lệch
                  </th>
                  <th className="border border-slate-900 px-1.5 py-2 text-center font-bold">
                    Trạng thái đồng bộ
                  </th>
                  <th className="border border-slate-900 px-1.5 py-2 text-center font-bold">
                    Trạng thái gửi
                  </th>
                </tr>
              </thead>
              <tbody>
                {filteredRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={14}
                      className="border border-slate-900 px-4 py-6 text-center font-sans text-sm text-slate-500"
                    >
                      Không có cơ sở nào khớp với bộ lọc đang chọn.
                    </td>
                  </tr>
                ) : (
                  filteredRows.map((row) => {
                    const {
                      branch,
                      report,
                      effectiveSoftware: sw,
                      evaluation,
                      snapshotDiverged,
                    } = row;

                    const legacyTotalDiff =
                      !sw && report && row.legacySoftwareTotal !== null
                        ? getActualTotalStudents(report) - row.legacySoftwareTotal
                        : null;

                    const recalcInfo = sw ? getRecalculatedSnapshotMetrics(sw) : null;

                    return (
                      <tr
                        key={branch.branchCode}
                        className="group hover:bg-slate-50/80 transition-colors"
                      >
                        {/* 1. Tên cơ sở */}
                        <td className="border border-slate-900 px-1.5 py-2 align-middle font-bold whitespace-nowrap">
                          <div className="flex items-center justify-between gap-1">
                            <span>{branch.branchName}</span>
                            <button
                              type="button"
                              onClick={() => onSelectBranchToReport(branch.branchCode)}
                              className="no-print opacity-0 group-hover:opacity-100 focus:opacity-100 text-[11px] font-sans font-normal text-blue-800 hover:underline inline-flex items-center gap-0.5 cursor-pointer shrink-0"
                            >
                              <Edit3 className="w-3 h-3" />
                              <span>{report ? 'Sửa' : 'Nhập'}</span>
                            </button>
                          </div>
                          {snapshotDiverged && (
                            <div
                              className="no-print text-[10px] font-sans font-normal text-amber-800 mt-0.5 flex items-center gap-0.5"
                              title="Số liệu điểm danh thay đổi sau khi đã gửi báo cáo"
                            >
                              <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
                              <span>Có cập nhật sau khi gửi</span>
                            </div>
                          )}
                        </td>

                        {/* 2. Đi học thực tế */}
                        <td className="border border-slate-900 px-1.5 py-2 text-center font-mono font-semibold align-middle">
                          {report ? (
                            formatNumberVN(report.attendingCount)
                          ) : (
                            <span className="text-slate-400 font-sans font-normal text-xs">—</span>
                          )}
                        </td>

                        {/* 3. Nghỉ thực tế */}
                        <td className="border border-slate-900 px-1.5 py-2 text-center font-mono align-middle">
                          {report ? (
                            formatNumberVN(report.absentCount)
                          ) : (
                            <span className="text-slate-400 font-sans font-normal text-xs">—</span>
                          )}
                        </td>

                        {/* 4. Học chính (C) */}
                        <td className="border border-slate-900 px-1.5 py-2 text-center font-mono align-middle bg-blue-50/20">
                          {sw ? (
                            formatNumberVN(sw.present)
                          ) : (
                            <span className="text-slate-400 font-sans text-xs">—</span>
                          )}
                        </td>

                        {/* 5. Học bù (B) */}
                        <td className="border border-slate-900 px-1.5 py-2 text-center font-mono align-middle bg-blue-50/20">
                          {sw ? (
                            formatNumberVN(sw.makeup)
                          ) : (
                            <span className="text-slate-400 font-sans text-xs">—</span>
                          )}
                        </td>

                        {/* 6. Học tăng cường (TC) */}
                        <td className="border border-slate-900 px-1.5 py-2 text-center font-mono align-middle bg-blue-50/20">
                          {sw ? (
                            formatNumberVN(sw.supplementary)
                          ) : (
                            <span className="text-slate-400 font-sans text-xs">—</span>
                          )}
                        </td>

                        {/* 7. Tổng đi học (C+B+TC) */}
                        <td className="border border-slate-900 px-1.5 py-2 text-center font-mono font-semibold align-middle bg-blue-50/40">
                          {sw ? (
                            <div>
                              <span>{formatNumberVN(sw.totalAttending)}</span>
                              {recalcInfo?.isLegacyFormula && recalcInfo.supplementary > 0 && (
                                <div
                                  className="text-[10px] font-sans font-normal text-slate-500"
                                  title="Số liệu lưu theo công thức cũ (C+B); giá trị tính lại theo công thức mới (C+B+TC)"
                                >
                                  (Tính lại: {formatNumberVN(recalcInfo.totalAttending)})
                                </div>
                              )}
                            </div>
                          ) : row.legacySoftwareTotal !== null ? (
                            <span title="Tổng số HS trên phần mềm (bản ghi lịch sử)">
                              {formatNumberVN(row.legacySoftwareTotal)}
                            </span>
                          ) : (
                            <span className="text-slate-400 font-sans font-normal text-xs">—</span>
                          )}
                        </td>

                        {/* 8. Nghỉ trên phần mềm */}
                        <td className="border border-slate-900 px-1.5 py-2 text-center font-mono align-middle bg-blue-50/20">
                          {sw ? (
                            formatNumberVN(sw.absent)
                          ) : (
                            <span className="text-slate-400 font-sans text-xs">—</span>
                          )}
                        </td>

                        {/* 9. Chưa điểm danh */}
                        <td
                          className={`border border-slate-900 px-1.5 py-2 text-center font-mono align-middle bg-blue-50/20 ${
                            sw && (sw.unmarkedCount > 0 || sw.unmarkedStatus === 'unknown')
                              ? 'text-red-800 font-bold'
                              : ''
                          }`}
                        >
                          {sw ? (
                            formatUnmarkedDisplay(sw.unmarkedCount, sw.unmarkedStatus)
                          ) : (
                            <span className="text-slate-400 font-sans text-xs">—</span>
                          )}
                        </td>

                        {/* 10. Lệch đi học */}
                        <td className="border border-slate-900 px-1.5 py-2 text-center font-mono font-semibold align-middle">
                          {evaluation.attendingDiff !== null ? (
                            <span
                              className={
                                evaluation.attendingDiff === 0
                                  ? 'text-emerald-800'
                                  : 'text-amber-800'
                              }
                            >
                              {formatSignedDiffVN(evaluation.attendingDiff)}
                            </span>
                          ) : legacyTotalDiff !== null ? (
                            <span
                              className={
                                legacyTotalDiff === 0 ? 'text-emerald-800' : 'text-amber-800'
                              }
                            >
                              {formatSignedDiffVN(legacyTotalDiff)}
                            </span>
                          ) : (
                            <span className="text-slate-400 font-sans font-normal text-xs">—</span>
                          )}
                        </td>

                        {/* 11. Lệch nghỉ */}
                        <td className="border border-slate-900 px-1.5 py-2 text-center font-mono font-semibold align-middle">
                          {evaluation.absentDiff !== null ? (
                            <span
                              className={
                                evaluation.absentDiff === 0 ? 'text-emerald-800' : 'text-amber-800'
                              }
                            >
                              {formatSignedDiffVN(evaluation.absentDiff)}
                            </span>
                          ) : (
                            <span className="text-slate-400 font-sans font-normal text-xs">—</span>
                          )}
                        </td>

                        {/* 12. Nguyên nhân chênh lệch */}
                        <td className="border border-slate-900 px-2 py-2 align-middle text-xs leading-snug">
                          {report ? (
                            <div className="space-y-0.5">
                              {report.discrepancyReason && (
                                <div className="text-amber-950 font-medium">
                                  • Lệch: {report.discrepancyReason}
                                  {report.remediationPlan ? ` (XL: ${report.remediationPlan})` : ''}
                                </div>
                              )}
                              <div className="text-slate-800">
                                {report.generalNotes || report.softwareDeploymentNotes}
                              </div>
                            </div>
                          ) : (
                            <span className="text-slate-400 font-sans italic">
                              Chưa có giải trình từ cơ sở
                            </span>
                          )}
                        </td>

                        {/* 13. Trạng thái đồng bộ */}
                        <td className="border border-slate-900 px-1.5 py-2 text-center align-middle">
                          {renderSyncBadge(row)}
                          {row.metricsSource === 'stale_cache' && (
                            <div className="no-print text-[10px] font-sans text-amber-800 mt-0.5">
                              Cache cũ (lỗi kết nối)
                            </div>
                          )}
                          {viewSnapshotMode === 'latest' && row.metricsSource === 'snapshot' && (
                            <div className="no-print text-[10px] font-sans text-slate-500 mt-0.5">
                              Bản chụp lúc gửi
                            </div>
                          )}
                          {sw?.syncedAt && (
                            <div className="no-print text-[10px] font-mono text-slate-500 mt-0.5">
                              {formatDateTimeVN(sw.syncedAt).split(' ')[0]}
                            </div>
                          )}
                        </td>

                        {/* 14. Trạng thái gửi báo cáo */}
                        <td className="border border-slate-900 px-1.5 py-2 text-center align-middle whitespace-nowrap">
                          {report ? (
                            <span className="inline-block text-[11px] font-sans font-semibold text-emerald-800">
                              Đã gửi
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onSelectBranchToReport(branch.branchCode)}
                              className="inline-block text-[11px] font-sans font-medium text-amber-800 hover:underline cursor-pointer"
                            >
                              Chưa gửi
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>

              {/* System-wide Totals Footer Row (14 columns) */}
              <tfoot>
                <tr className="bg-slate-100 font-bold text-slate-950">
                  <td className="border border-slate-900 px-1.5 py-2 text-left">
                    TỔNG TOÀN HỆ THỐNG ({paddedReportCount}/{String(activeBranches.length).padStart(2, '0')} CS)
                  </td>
                  <td className="border border-slate-900 px-1.5 py-2 text-center font-mono">
                    {formatNumberVN(totalAttending)}
                  </td>
                  <td className="border border-slate-900 px-1.5 py-2 text-center font-mono">
                    {formatNumberVN(totalAbsent)}
                  </td>
                  <td className="border border-slate-900 px-1.5 py-2 text-center font-mono">
                    {hasAnyRichSoftwareMetrics ? formatNumberVN(sumSwPresent) : '—'}
                  </td>
                  <td className="border border-slate-900 px-1.5 py-2 text-center font-mono">
                    {hasAnyRichSoftwareMetrics ? formatNumberVN(sumSwMakeup) : '—'}
                  </td>
                  <td className="border border-slate-900 px-1.5 py-2 text-center font-mono">
                    {hasAnyRichSoftwareMetrics ? formatNumberVN(sumSwSupplementary) : '—'}
                  </td>
                  <td className="border border-slate-900 px-1.5 py-2 text-center font-mono">
                    {hasAnyRichSoftwareMetrics
                      ? formatNumberVN(sumSwAttending)
                      : hasAnySoftwareAtAll
                      ? formatNumberVN(totalSoftwareStudents)
                      : '—'}
                  </td>
                  <td className="border border-slate-900 px-1.5 py-2 text-center font-mono">
                    {hasAnyRichSoftwareMetrics ? formatNumberVN(sumSwAbsent) : '—'}
                  </td>
                  <td className="border border-slate-900 px-1.5 py-2 text-center font-mono">
                    {hasAnyRichSoftwareMetrics
                      ? formatUnmarkedDisplay(
                          sumSwUnmarked,
                          hasAnyUnknownUnmarked ? 'unknown' : 'known'
                        )
                      : '—'}
                  </td>
                  <td className="border border-slate-900 px-1.5 py-2 text-center font-mono">
                    {totalAttendingDiff !== null
                      ? formatSignedDiffVN(totalAttendingDiff)
                      : totalSoftwareDiff !== null
                      ? formatSignedDiffVN(-totalSoftwareDiff)
                      : '—'}
                  </td>
                  <td className="border border-slate-900 px-1.5 py-2 text-center font-mono">
                    {totalAbsentDiff !== null ? formatSignedDiffVN(totalAbsentDiff) : '—'}
                  </td>
                  <td colSpan={3} className="border border-slate-900 px-2 py-2 text-left text-xs font-normal">
                    Tổng thực tế: <strong className="font-mono">{formatNumberVN(totalActualStudents)}</strong> · Tổng ghi nhận PM:{' '}
                    <strong className="font-mono">
                      {hasAnySoftwareAtAll ? formatNumberVN(totalSoftwareStudents) : '—'}
                    </strong>
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>

        {/* SECTION III: TÌNH HÌNH TRIỂN KHAI PHẦN MỀM & ĐỐI SOÁT SỐ LIỆU HỌC SINH */}
        <div className="mb-6 sm:mb-7">
          <h2 className="text-sm sm:text-base font-bold text-slate-950 mb-1.5">
            III. TÌNH HÌNH TRIỂN KHAI PHẦN MỀM & ĐỐI SOÁT SỐ LIỆU HỌC SINH
          </h2>
          {softwareSectionData.introParagraphs.map((paragraph, idx) => (
            <p
              key={`intro-${idx}`}
              className="font-document text-sm sm:text-base text-slate-900 leading-relaxed mb-2 last:mb-0"
            >
              {paragraph}
            </p>
          ))}

          {softwareSectionData.discrepancyIntro && (
            <p className="font-document text-sm sm:text-base text-slate-900 leading-relaxed mt-2 mb-2.5">
              {softwareSectionData.discrepancyIntro}
            </p>
          )}

          {softwareSectionData.discrepancyDetails.length > 0 && (
            <div className="space-y-3 mb-3">
              {softwareSectionData.discrepancyDetails.map((detail) => (
                <div
                  key={detail.branchCode}
                  className="pl-3 sm:pl-4 border-l-2 border-slate-300 font-document text-sm sm:text-base text-slate-900"
                >
                  <div className="font-bold text-slate-950">Cơ sở {detail.branchName}</div>
                  <ul className="mt-1 space-y-1 pl-3 sm:pl-4 leading-relaxed">
                    {detail.items.map((item, idx) => (
                      <li key={idx} className="flex flex-col sm:flex-row sm:gap-1.5">
                        <span className="font-semibold text-slate-800 shrink-0">
                          • {item.label}:
                        </span>
                        <span className="text-slate-900">{item.value}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}

          {softwareSectionData.incompleteIntro && (
            <p className="font-document text-sm sm:text-base text-slate-900 leading-relaxed mt-3 mb-2">
              {softwareSectionData.incompleteIntro}
            </p>
          )}

          {softwareSectionData.incompleteDetails.length > 0 && (
            <div className="space-y-2.5">
              {softwareSectionData.incompleteDetails.map((detail) => (
                <div
                  key={`inc-${detail.branchCode}`}
                  className="pl-3 sm:pl-4 border-l-2 border-slate-300 font-document text-sm sm:text-base text-slate-900"
                >
                  <div className="font-bold text-slate-950">Cơ sở {detail.branchName}</div>
                  <ul className="mt-1 space-y-1 pl-3 sm:pl-4 leading-relaxed">
                    {detail.items.map((item, idx) => (
                      <li key={idx} className="flex flex-col sm:flex-row sm:gap-1.5">
                        <span className="font-semibold text-slate-800 shrink-0">
                          • {item.label}:
                        </span>
                        <span className="text-slate-900">{item.value}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* SECTION IV: VẤN ĐỀ CẦN XỬ LÝ / CHỈ ĐẠO */}
        <div className="mb-6 sm:mb-7">
          <h2 className="text-sm sm:text-base font-bold text-slate-950 mb-1.5">
            IV. VẤN ĐỀ CẦN XỬ LÝ / CHỈ ĐẠO
          </h2>
          <p className="font-document text-sm sm:text-base text-slate-900 leading-relaxed mb-2.5 last:mb-0">
            {issuesSectionData.introParagraph}
          </p>

          {issuesSectionData.branchDetails.length > 0 && (
            <div className="space-y-3">
              {issuesSectionData.branchDetails.map((detail) => (
                <div
                  key={`issue-${detail.branchCode}`}
                  className={`pl-3 sm:pl-4 border-l-2 font-document text-sm sm:text-base text-slate-900 ${
                    detail.isUrgent ? 'border-amber-600' : 'border-slate-300'
                  }`}
                >
                  <div className="font-bold text-slate-950">Cơ sở {detail.branchName}</div>
                  <ul className="mt-1 space-y-1 pl-3 sm:pl-4 leading-relaxed">
                    {detail.items.map((item, idx) => (
                      <li key={idx} className="flex flex-col sm:flex-row sm:gap-1.5">
                        <span className="font-semibold text-slate-800 shrink-0">
                          • {item.label}:
                        </span>
                        <span className="text-slate-900">{item.value}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* SECTION V: BÁO CÁO TÌNH HÌNH LỚP HỌC & SỰ VỤ CÁC CƠ SỞ */}
        <div className="mb-6 sm:mb-7">
          <h2 className="text-sm sm:text-base font-bold text-slate-950 mb-2">
            V. BÁO CÁO TÌNH HÌNH LỚP HỌC & SỰ VỤ CÁC CƠ SỞ
          </h2>

          {branchClassIncidentSections.length === 0 ? (
            <p className="font-document text-sm sm:text-base text-slate-800 leading-relaxed">
              Chưa có cơ sở nào ghi nhận chi tiết tình hình lớp học hoặc sự vụ phát sinh trong ngày{' '}
              {formattedDate}.
            </p>
          ) : (
            <div className="space-y-4">
              {/* System-wide 5-card summary strip (4 incident counts + parent signature rate) */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center font-sans">
                <div className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2">
                  <div className="text-[11px] text-slate-600">Sự vụ mới</div>
                  <div className="font-mono font-bold text-base text-blue-900">{sysIncNew}</div>
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2">
                  <div className="text-[11px] text-slate-600">Đang xử lý</div>
                  <div className="font-mono font-bold text-base text-amber-800">
                    {sysIncInProgress}
                  </div>
                </div>
                <div
                  className={`border rounded-lg px-2.5 py-2 ${
                    sysIncOverdue > 0
                      ? 'bg-red-50 border-red-300 text-red-900'
                      : 'bg-slate-50 border-slate-200 text-slate-900'
                  }`}
                >
                  <div className="text-[11px] font-medium">Quá hạn</div>
                  <div className="font-mono font-bold text-base">{sysIncOverdue}</div>
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2">
                  <div className="text-[11px] text-slate-600">Đã xong</div>
                  <div className="font-mono font-bold text-base text-emerald-800">
                    {sysIncResolved}
                  </div>
                </div>
                <div className="col-span-2 sm:col-span-1 bg-blue-50/70 border border-blue-200 rounded-lg px-2.5 py-2">
                  <div className="text-[11px] text-blue-900 font-medium">Tỉ lệ chữ ký PH</div>
                  <div className="font-mono font-bold text-base text-blue-950">
                    {systemSignatureRate !== null ? `${systemSignatureRate}%` : '—'}
                  </div>
                  {sysSigTotalSum > 0 && sysSigDirectOnlyCount === 0 && (
                    <div className="text-[10px] font-mono text-blue-800">
                      ({formatNumberVN(sysSigSignedSum)}/{formatNumberVN(sysSigTotalSum)})
                    </div>
                  )}
                </div>
              </div>

              {/* Per-branch separated sections */}
              {branchClassIncidentSections.map((sec) => (
                <div
                  key={`cir-${sec.branchCode}`}
                  className="border border-slate-300 rounded-lg p-3.5 sm:p-4 space-y-3 bg-white"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200">
                    <div className="font-document font-bold text-sm sm:text-base text-slate-950">
                      Cơ sở {sec.branchName}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-sans">
                      {sec.report.parentSignature &&
                        typeof sec.report.parentSignature.ratePercent === 'number' && (
                          <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-950 border border-indigo-200 font-semibold font-mono">
                            Chữ ký PH: {sec.report.parentSignature.ratePercent}%
                            {typeof sec.report.parentSignature.signedCount === 'number' &&
                            typeof sec.report.parentSignature.totalCount === 'number'
                              ? ` (${sec.report.parentSignature.signedCount}/${sec.report.parentSignature.totalCount})`
                              : ''}
                          </span>
                        )}
                      <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-900 border border-blue-200 font-semibold">
                        Mới: {sec.summary.newCount}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-900 border border-amber-200 font-semibold">
                        Đang XL: {sec.summary.inProgressCount}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded border font-semibold ${
                          sec.summary.overdueCount > 0
                            ? 'bg-red-50 text-red-900 border-red-300'
                            : 'bg-slate-100 text-slate-600 border-slate-200'
                        }`}
                      >
                        Quá hạn: {sec.summary.overdueCount}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-900 border border-emerald-200 font-semibold">
                        Đã xong: {sec.summary.resolvedCount}
                      </span>
                    </div>
                  </div>

                  {/* Parent signature rate detail line */}
                  {sec.report.parentSignature && (
                    <div className="p-2.5 bg-blue-50/50 border border-blue-200/80 rounded-md font-document text-xs sm:text-sm text-slate-900 flex flex-wrap items-baseline justify-between gap-2">
                      <div>
                        <span className="font-bold text-blue-950">
                          Tỉ lệ chữ ký phụ huynh cả trung tâm:
                        </span>{' '}
                        <span className="font-mono font-bold text-blue-950">
                          {typeof sec.report.parentSignature.ratePercent === 'number'
                            ? `${sec.report.parentSignature.ratePercent}%`
                            : '—'}
                        </span>
                        {typeof sec.report.parentSignature.signedCount === 'number' &&
                          typeof sec.report.parentSignature.totalCount === 'number' && (
                            <span className="text-slate-700 font-mono text-xs ml-1.5">
                              ({formatNumberVN(sec.report.parentSignature.signedCount)}/
                              {formatNumberVN(sec.report.parentSignature.totalCount)} phiếu/bài)
                            </span>
                          )}
                      </div>
                      {sec.report.parentSignature.note && (
                        <div className="text-slate-700 text-xs">
                          <span className="font-semibold">Ghi chú:</span>{' '}
                          {sec.report.parentSignature.note}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Per-class daily status table */}
                  {sec.report.classRows.length > 0 && (
                    <div>
                      <div className="text-xs font-sans font-semibold text-slate-700 mb-1.5">
                        1. Tình hình các lớp ({sec.report.classRows.length} lớp — sĩ số từ phần mềm điểm danh):
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full border-collapse border border-slate-800 text-xs font-document">
                          <thead>
                            <tr className="bg-slate-100 text-slate-900">
                              <th className="border border-slate-800 px-2 py-1.5 text-left font-bold">
                                Tên lớp
                              </th>
                              <th className="border border-slate-800 px-2 py-1.5 text-left font-bold">
                                Môn
                              </th>
                              <th className="border border-slate-800 px-2 py-1.5 text-left font-bold">
                                Giáo viên
                              </th>
                              <th className="border border-slate-800 px-2 py-1.5 text-center font-bold whitespace-nowrap">
                                Sĩ số (Có mặt/Tổng)
                              </th>
                              <th className="border border-slate-800 px-2 py-1.5 text-left font-bold">
                                Điểm bất thường
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {sec.report.classRows.map((row) => (
                              <tr key={row.classId}>
                                <td className="border border-slate-800 px-2 py-1 font-semibold text-slate-950">
                                  {row.className}
                                </td>
                                <td className="border border-slate-800 px-2 py-1 text-slate-800">
                                  {row.subjectName}
                                </td>
                                <td className="border border-slate-800 px-2 py-1 text-slate-800">
                                  {row.teacherName}
                                </td>
                                <td className="border border-slate-800 px-2 py-1 text-center font-mono font-bold text-slate-950 whitespace-nowrap">
                                  {row.attendingCount}/{row.totalStudents}
                                </td>
                                <td className="border border-slate-800 px-2 py-1 text-slate-800">
                                  {row.anomalyNote || (
                                    <span className="text-slate-400 italic">Bình thường</span>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {/* Per-class incidents list */}
                  {sec.report.incidents.length > 0 && (
                    <div className="space-y-2">
                      <div className="text-xs font-sans font-semibold text-slate-700">
                        2. Chi tiết sự vụ của từng lớp ({sec.report.incidents.length} sự vụ):
                      </div>
                      <div className="space-y-2.5">
                        {sec.report.incidents.map((inc, idx) => {
                          const effStatus = getEffectiveIncidentStatus(inc, selectedDate);
                          const isOverdue = effStatus === 'overdue';
                          return (
                            <div
                              key={inc.id}
                              className={`pl-3 border-l-2 py-1 font-document text-xs sm:text-sm space-y-1 ${
                                isOverdue
                                  ? 'border-red-600 bg-red-50/40 pr-2.5 rounded-r'
                                  : inc.isUrgentEscalation
                                  ? 'border-amber-600 bg-amber-50/40 pr-2.5 rounded-r'
                                  : 'border-blue-800'
                              }`}
                            >
                              <div className="flex flex-wrap items-center gap-1.5 font-sans text-[11px]">
                                <span className="font-bold text-slate-900">#{idx + 1}</span>
                                <span className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-950 border border-blue-200 font-semibold">
                                  {getClassIncidentCategoryLabel(inc.category)}
                                </span>
                                <span
                                  className={`px-1.5 py-0.5 rounded border font-semibold ${
                                    effStatus === 'overdue'
                                      ? 'bg-red-100 text-red-900 border-red-300'
                                      : effStatus === 'resolved'
                                      ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                                      : effStatus === 'in_progress'
                                      ? 'bg-amber-100 text-amber-900 border-amber-300'
                                      : 'bg-slate-100 text-slate-800 border-slate-300'
                                  }`}
                                >
                                  {CLASS_INCIDENT_STATUS_LABELS[effStatus]}
                                </span>
                                {inc.isUrgentEscalation && (
                                  <span className="px-1.5 py-0.5 rounded bg-red-700 text-white font-semibold">
                                    KHẨN (2h / An toàn)
                                  </span>
                                )}
                                {inc.carriedOverFromDate && (
                                  <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-900 border border-amber-200">
                                    Giữ tiếp từ {formatDateVN(inc.carriedOverFromDate)}
                                  </span>
                                )}
                              </div>

                              <div className="text-slate-950 leading-relaxed">
                                <strong>Lớp {inc.className}</strong> — HS/Đối tượng:{' '}
                                <strong>{inc.studentName}</strong> (Lần thứ{' '}
                                <span className="font-mono font-bold">{inc.occurrenceCount}</span>):{' '}
                                {inc.issueDescription}
                              </div>

                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-0.5 text-slate-800 leading-relaxed">
                                {inc.actionsTaken && (
                                  <div>
                                    <span className="font-semibold">• Đã xử lý:</span>{' '}
                                    {inc.actionsTaken}
                                  </div>
                                )}
                                {inc.parentFeedback && (
                                  <div>
                                    <span className="font-semibold">• Phản hồi PH:</span>{' '}
                                    {inc.parentFeedback}
                                  </div>
                                )}
                              </div>

                              <div className="text-blue-950 leading-relaxed">
                                <span className="font-bold">• Đề xuất phương án xử lý:</span>{' '}
                                {inc.proposedPlan}
                              </div>

                              <div className="text-slate-700 text-xs font-sans">
                                <span>
                                  <strong>Người thực hiện:</strong> {inc.owner}
                                </span>
                                <span className="mx-2 text-slate-400">·</span>
                                <span>
                                  <strong>Hạn xử lý:</strong>{' '}
                                  <span className="font-mono">{formatDateVN(inc.dueDate)}</span>
                                </span>
                              </div>

                              {(isOverdue || inc.overdueReason || inc.alternativePlan) && (
                                <div className="mt-1 p-2 bg-red-50 border border-red-200 rounded text-xs text-red-950 space-y-0.5">
                                  {inc.overdueReason && (
                                    <div>
                                      <strong>Lý do quá hạn:</strong> {inc.overdueReason}
                                    </div>
                                  )}
                                  {inc.alternativePlan && (
                                    <div>
                                      <strong>Đề xuất phương án khác:</strong>{' '}
                                      {inc.alternativePlan}
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Board support requests at end of branch report */}
                  {sec.report.boardSupportRequests?.trim() && (
                    <div className="p-2.5 bg-amber-50/70 border border-amber-200 rounded-md font-document text-xs sm:text-sm text-amber-950">
                      <span className="font-bold">
                        Việc cần Ban Giám đốc quyết định / hỗ trợ:
                      </span>{' '}
                      {sec.report.boardSupportRequests.trim()}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* SECTION VI: NHẬN ĐỊNH CHUNG */}
        <div>
          <h2 className="text-sm sm:text-base font-bold text-slate-950 mb-1.5">
            VI. NHẬN ĐỊNH CHUNG
          </h2>
          {sectionAssessmentParagraphs.map((paragraph, idx) => (
            <p
              key={idx}
              className={`font-document text-sm sm:text-base text-slate-900 leading-relaxed mb-2 last:mb-0 ${
                paragraph.startsWith('• ')
                  ? 'pl-3 sm:pl-4 border-l-2 border-slate-300'
                  : ''
              }`}
            >
              {paragraph}
            </p>
          ))}
        </div>
      </div>
    </div>
  );
};
