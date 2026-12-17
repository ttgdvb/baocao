import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { User } from 'firebase/auth';
import { doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  AttendanceClassSummary,
  AttendanceDailyRecord,
  AttendanceSnapshot,
  BranchConfig,
  ClassDailyStatusRow,
  ClassIncidentReport,
  DailyReport,
  computeClassIncidentSummary,
  evaluateReconciliation,
  extractCarryOverIncidents,
  formatDateTimeVN,
  formatDateVN,
  formatNumberVN,
  formatSignedDiffVN,
  getActualTotalStudents,
  getRecalculatedSnapshotMetrics,
  getTodayISO,
  hasAttendanceChangedSinceSnapshot,
  sanitizeClassIncidentReport,
  toCleanSnapshot,
  validateClassIncidentReport,
} from '../types';
import { syncAttendanceForBranches } from '../services/attendanceApi';
import { ClassIncidentReportSection } from './ClassIncidentReportSection';
import {
  Check,
  FileEdit,
  Send,
  AlertCircle,
  RefreshCw,
  AlertTriangle,
  Link2Off,
  CheckCircle2,
  Clock,
  History,
} from 'lucide-react';

function createEmptyClassIncidentReport(): ClassIncidentReport {
  return {
    summary: { newCount: 0, inProgressCount: 0, overdueCount: 0, resolvedCount: 0 },
    classRows: [],
    incidents: [],
    boardSupportRequests: '',
  };
}

function mergeClassRowsWithLive(
  existingRows: ClassDailyStatusRow[],
  liveSummaries?: AttendanceClassSummary[]
): ClassDailyStatusRow[] {
  if (!liveSummaries || liveSummaries.length === 0) {
    return existingRows;
  }
  const existingNoteById = new Map<string, string>();
  const existingManualRows: ClassDailyStatusRow[] = [];
  for (const row of existingRows || []) {
    if (row.source === 'manual') {
      existingManualRows.push(row);
    } else if (row.classId) {
      existingNoteById.set(row.classId, row.anomalyNote || '');
    }
  }

  const appRows: ClassDailyStatusRow[] = liveSummaries.map((c) => ({
    classId: c.classId,
    className: c.className,
    subjectName: c.subjectName,
    teacherName: c.teacherName,
    attendingCount: c.attendingCount,
    totalStudents: c.totalStudents,
    source: 'app',
    anomalyNote: existingNoteById.get(c.classId) ?? '',
  }));

  return [...appRows, ...existingManualRows];
}

interface BranchReportFormProps {
  user: User | null;
  selectedDate: string;
  onDateChange: (date: string) => void;
  branches: BranchConfig[];
  reportsForDate: DailyReport[];
  recentReports?: DailyReport[];
  attendanceByBranch: Record<string, AttendanceDailyRecord>;
  onAttendanceUpdated: (records: Record<string, AttendanceDailyRecord>) => void;
  preselectedBranchCode?: string;
  onSuccessSubmit?: () => void;
}

export const BranchReportForm: React.FC<BranchReportFormProps> = ({
  user,
  selectedDate,
  onDateChange,
  branches,
  reportsForDate,
  recentReports = [],
  attendanceByBranch,
  onAttendanceUpdated,
  preselectedBranchCode,
  onSuccessSubmit,
}) => {
  const activeBranches = branches.filter((b) => b.isActive);
  const [branchCode, setBranchCode] = useState<string>(
    preselectedBranchCode || (activeBranches[0]?.branchCode ?? 'lam-thao')
  );

  // Group A: Actual figures entered by manager
  const [attendingCount, setAttendingCount] = useState<string>('');
  const [absentCount, setAbsentCount] = useState<string>('');

  // Discrepancy explanation (Mandatory when Group A and Group B differ)
  const [discrepancyReason, setDiscrepancyReason] = useState<string>('');
  const [remediationPlan, setRemediationPlan] = useState<string>('');

  // Narrative fields
  const [softwareDeploymentNotes, setSoftwareDeploymentNotes] = useState<string>(
    'Đã cập nhật đầy đủ sĩ số và điểm danh học sinh trên phần mềm.'
  );
  const [generalNotes, setGeneralNotes] = useState<string>('Không phát sinh theo phiếu báo cáo.');
  const [hasUrgentIssue, setHasUrgentIssue] = useState<boolean>(false);
  const [authorName, setAuthorName] = useState<string>(user?.displayName || 'Quản lý cơ sở');

  // Class status & incident daily report section
  const [classIncidentReport, setClassIncidentReport] = useState<ClassIncidentReport>(() =>
    createEmptyClassIncidentReport()
  );
  const [carriedOverSourceDate, setCarriedOverSourceDate] = useState<string | null>(null);
  const autoCarryAppliedKeyRef = useRef<string>('');

  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [feedbackMsg, setFeedbackMsg] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    if (preselectedBranchCode) {
      setBranchCode(preselectedBranchCode);
    }
  }, [preselectedBranchCode]);

  const selectedBranchObj = branches.find((b) => b.branchCode === branchCode) || null;
  const existingReport = reportsForDate.find((r) => r.branchCode === branchCode);
  const rawLiveRecord = attendanceByBranch[branchCode] || null;
  const liveRecord =
    rawLiveRecord &&
    rawLiveRecord.reportDate === selectedDate &&
    (!selectedBranchObj?.attendanceBranchId ||
      rawLiveRecord.attendanceBranchId === selectedBranchObj.attendanceBranchId.trim())
      ? rawLiveRecord
      : null;

  const selectedDateRef = useRef(selectedDate);
  selectedDateRef.current = selectedDate;
  const branchCodeRef = useRef(branchCode);
  branchCodeRef.current = branchCode;
  const selectedAttendanceBranchIdRef = useRef(selectedBranchObj?.attendanceBranchId?.trim() || '');
  selectedAttendanceBranchIdRef.current = selectedBranchObj?.attendanceBranchId?.trim() || '';
  const branchSyncSeqRef = useRef<number>(0);
  const branchSyncAbortRef = useRef<AbortController | null>(null);

  // Trigger automated attendance sync for the selected branch & date with race-condition protection
  const triggerBranchSync = useCallback(
    async (forceRefresh = false): Promise<AttendanceDailyRecord | null> => {
      if (!selectedBranchObj) return null;
      const targetBranchCode = selectedBranchObj.branchCode;
      const targetAttendanceBranchId = selectedBranchObj.attendanceBranchId?.trim() || '';
      const targetDate = selectedDate;

      if (!targetAttendanceBranchId) {
        setSyncError(null);
        return null;
      }

      if (branchSyncAbortRef.current) {
        branchSyncAbortRef.current.abort();
      }
      const controller = new AbortController();
      branchSyncAbortRef.current = controller;
      const reqSeq = ++branchSyncSeqRef.current;

      const isCurrentContext = () =>
        !controller.signal.aborted &&
        reqSeq === branchSyncSeqRef.current &&
        selectedDateRef.current === targetDate &&
        branchCodeRef.current === targetBranchCode &&
        selectedAttendanceBranchIdRef.current === targetAttendanceBranchId;

      setIsSyncing(true);
      setSyncError(null);
      try {
        const res = await syncAttendanceForBranches({
          reportDate: targetDate,
          branches: [selectedBranchObj],
          forceRefresh,
          requireBranchAuth: false,
          signal: controller.signal,
        });
        if (!isCurrentContext()) return null;

        if (res.recordsByBranch) {
          onAttendanceUpdated(res.recordsByBranch);
        }
        const branchRes = res.results?.find((r) => r.branchCode === targetBranchCode);
        if (branchRes && (branchRes.status === 'error' || branchRes.status === 'stale')) {
          setSyncError(branchRes.errorMessage || 'Không thể làm mới dữ liệu điểm danh từ máy chủ.');
        } else if (branchRes && branchRes.status === 'not_configured') {
          setSyncError(branchRes.errorMessage || 'Admin chưa cấu hình tài khoản kết nối API.');
        }
        return branchRes?.record || res.recordsByBranch?.[targetBranchCode] || null;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return null;
        }
        if (isCurrentContext()) {
          setSyncError(
            err instanceof Error ? err.message : 'Lỗi kết nối khi tải dữ liệu điểm danh.'
          );
        }
        return attendanceByBranch[targetBranchCode] || null;
      } finally {
        if (reqSeq === branchSyncSeqRef.current) {
          setIsSyncing(false);
        }
      }
    },
    [selectedBranchObj, selectedDate, onAttendanceUpdated, attendanceByBranch]
  );

  // Sync automatically on open, when branchCode changes, or when selectedDate changes, plus 60s interval
  useEffect(() => {
    setSyncError(null);
    triggerBranchSync(false);
    const intervalId = window.setInterval(() => {
      triggerBranchSync(false);
    }, 60_000);
    return () => {
      window.clearInterval(intervalId);
      if (branchSyncAbortRef.current) {
        branchSyncAbortRef.current.abort();
        branchSyncAbortRef.current = null;
      }
      branchSyncSeqRef.current += 1;
    };
  }, [branchCode, selectedDate, selectedBranchObj?.attendanceBranchId]);

  // Populate form state when switching branch/date or loading existing report
  useEffect(() => {
    const contextKey = `${selectedDate}_${branchCode}`;
    if (existingReport) {
      setAttendingCount(String(existingReport.attendingCount));
      setAbsentCount(String(existingReport.absentCount));
      setDiscrepancyReason(existingReport.discrepancyReason || '');
      setRemediationPlan(existingReport.remediationPlan || '');
      setSoftwareDeploymentNotes(
        existingReport.softwareDeploymentNotes ||
          'Đã cập nhật đầy đủ sĩ số và điểm danh học sinh trên phần mềm.'
      );
      setGeneralNotes(existingReport.generalNotes);
      setHasUrgentIssue(existingReport.hasUrgentIssue);
      setAuthorName(existingReport.authorName || user?.displayName || 'Quản lý cơ sở');

      const legacyIssues = (existingReport.issuesAndProposals || '').trim();
      const hasCustomLegacyIssues =
        Boolean(legacyIssues) &&
        !legacyIssues.toLowerCase().includes('không có khó khăn') &&
        !legacyIssues.toLowerCase().includes('không phát sinh');

      if (existingReport.classIncidentReport) {
        const mergedRows = mergeClassRowsWithLive(
          existingReport.classIncidentReport.classRows || [],
          liveRecord?.classSummaries
        );
        const loadedIncidents = existingReport.classIncidentReport.incidents || [];
        setClassIncidentReport({
          summary: computeClassIncidentSummary(loadedIncidents, selectedDate),
          classRows: mergedRows,
          incidents: loadedIncidents,
          ...(existingReport.classIncidentReport.parentSignature
            ? { parentSignature: existingReport.classIncidentReport.parentSignature }
            : {}),
          boardSupportRequests:
            existingReport.classIncidentReport.boardSupportRequests ||
            (hasCustomLegacyIssues ? legacyIssues : ''),
        });
      } else {
        setClassIncidentReport({
          summary: { newCount: 0, inProgressCount: 0, overdueCount: 0, resolvedCount: 0 },
          classRows: mergeClassRowsWithLive([], liveRecord?.classSummaries),
          incidents: [],
          boardSupportRequests: hasCustomLegacyIssues ? legacyIssues : '',
        });
      }
      setCarriedOverSourceDate(null);
      autoCarryAppliedKeyRef.current = contextKey;
    } else {
      setAttendingCount('');
      setAbsentCount('0');
      setDiscrepancyReason('');
      setRemediationPlan('');
      setSoftwareDeploymentNotes('Đã cập nhật đầy đủ sĩ số và điểm danh học sinh trên phần mềm.');
      setGeneralNotes('Không phát sinh theo phiếu báo cáo.');
      setHasUrgentIssue(false);
      setAuthorName(
        user?.displayName || selectedBranchObj?.managerName || 'Quản lý cơ sở'
      );

      const carry = extractCarryOverIncidents(recentReports, branchCode, selectedDate);
      setClassIncidentReport({
        summary: computeClassIncidentSummary(carry.incidents, selectedDate),
        classRows: mergeClassRowsWithLive([], liveRecord?.classSummaries),
        incidents: carry.incidents,
        boardSupportRequests: '',
      });
      setCarriedOverSourceDate(carry.sourceDate);
      autoCarryAppliedKeyRef.current = carry.incidents.length > 0 ? contextKey : '';
    }
    setFeedbackMsg(null);
  }, [branchCode, selectedDate, existingReport?.id]);

  // Keep read-only app class attendance rows synced whenever liveRecord.classSummaries arrives/updates
  const liveClassSummariesSignature = useMemo(() => {
    const list = liveRecord?.classSummaries;
    if (!list || list.length === 0) return '';
    return list
      .map(
        (c) =>
          `${c.classId}:${c.className}:${c.subjectName}:${c.teacherName}:${c.attendingCount}/${c.totalStudents}`
      )
      .join('|');
  }, [liveRecord?.classSummaries]);

  useEffect(() => {
    if (!liveRecord?.classSummaries || liveRecord.classSummaries.length === 0) return;
    setClassIncidentReport((prev) => ({
      ...prev,
      classRows: mergeClassRowsWithLive(prev.classRows, liveRecord.classSummaries),
    }));
  }, [liveClassSummariesSignature]);

  // Detect any unresolved prior-day incidents not yet in today's report
  const pendingCarryOver = useMemo(() => {
    const carry = extractCarryOverIncidents(recentReports, branchCode, selectedDate);
    const existingIds = new Set(classIncidentReport.incidents.map((i) => i.id));
    const missing = carry.incidents.filter((i) => !existingIds.has(i.id));
    return {
      sourceDate: missing.length > 0 ? carry.sourceDate : null,
      incidents: missing,
    };
  }, [recentReports, branchCode, selectedDate, classIncidentReport.incidents]);

  // If recentReports finishes loading after mount for a brand-new report, auto-carry once
  useEffect(() => {
    const contextKey = `${selectedDate}_${branchCode}`;
    if (
      !existingReport &&
      autoCarryAppliedKeyRef.current !== contextKey &&
      classIncidentReport.incidents.length === 0 &&
      pendingCarryOver.incidents.length > 0
    ) {
      autoCarryAppliedKeyRef.current = contextKey;
      setClassIncidentReport((prev) => ({
        ...prev,
        incidents: pendingCarryOver.incidents,
        summary: computeClassIncidentSummary(pendingCarryOver.incidents, selectedDate),
      }));
      setCarriedOverSourceDate(pendingCarryOver.sourceDate);
    }
  }, [
    existingReport,
    branchCode,
    selectedDate,
    classIncidentReport.incidents.length,
    pendingCarryOver.incidents,
    pendingCarryOver.sourceDate,
  ]);

  const handleImportCarryOver = () => {
    if (pendingCarryOver.incidents.length === 0) return;
    setClassIncidentReport((prev) => {
      const existingIds = new Set(prev.incidents.map((i) => i.id));
      const additions = pendingCarryOver.incidents.filter((i) => !existingIds.has(i.id));
      const nextIncidents = [...prev.incidents, ...additions].slice(0, 50);
      return {
        ...prev,
        incidents: nextIncidents,
        summary: computeClassIncidentSummary(nextIncidents, selectedDate),
      };
    });
    setCarriedOverSourceDate(pendingCarryOver.sourceDate);
  };

  const parsedAttendingOrNull =
    attendingCount.trim() === '' ? null : parseInt(attendingCount, 10);
  const parsedAbsentOrNull =
    absentCount.trim() === '' ? null : parseInt(absentCount, 10);

  const actualTotalPreview =
    parsedAttendingOrNull !== null &&
    !isNaN(parsedAttendingOrNull) &&
    parsedAbsentOrNull !== null &&
    !isNaN(parsedAbsentOrNull)
      ? parsedAttendingOrNull + parsedAbsentOrNull
      : (parseInt(attendingCount, 10) || 0) + (parseInt(absentCount, 10) || 0);

  // For active form reconciliation, compare against latest liveRecord (or existingReport.attendanceSnapshot if offline)
  const activeMetricsForForm: AttendanceSnapshot | null =
    liveRecord || existingReport?.attendanceSnapshot || null;

  const reconciliation = evaluateReconciliation({
    actualAttending:
      parsedAttendingOrNull !== null && !isNaN(parsedAttendingOrNull)
        ? parsedAttendingOrNull
        : null,
    actualAbsent:
      parsedAbsentOrNull !== null && !isNaN(parsedAbsentOrNull)
        ? parsedAbsentOrNull
        : null,
    branch: selectedBranchObj,
    liveAttendance: liveRecord,
    savedSnapshot: liveRecord ? null : existingReport?.attendanceSnapshot || null,
    connectionError: Boolean(syncError && !activeMetricsForForm),
    preferLatest: true,
  });

  const snapshotChangedAfterSubmit = hasAttendanceChangedSinceSnapshot(
    existingReport?.attendanceSnapshot,
    liveRecord
  );

  const handleQuickPreset = (preset: 'normal' | 'software-pending') => {
    if (preset === 'normal') {
      setGeneralNotes('Không phát sinh theo phiếu báo cáo.');
      setSoftwareDeploymentNotes('Đã cập nhật đầy đủ sĩ số và điểm danh học sinh trên phần mềm.');
    } else if (preset === 'software-pending') {
      setSoftwareDeploymentNotes(
        'Đang cập nhật bổ sung hồ sơ học sinh mới phát sinh trong ngày lên phần mềm.'
      );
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
        text: 'Vui lòng nhập số học sinh đi học thực tế hợp lệ (từ 0 đến 50.000).',
      });
      return;
    }

    if (isNaN(parsedAbsent) || parsedAbsent < 0 || parsedAbsent > 50000) {
      setFeedbackMsg({
        type: 'error',
        text: 'Vui lòng nhập số học sinh nghỉ thực tế hợp lệ (từ 0 đến 50.000).',
      });
      return;
    }

    const incidentValidationError = validateClassIncidentReport(
      classIncidentReport,
      selectedDate
    );
    if (incidentValidationError) {
      setFeedbackMsg({
        type: 'error',
        text: incidentValidationError,
      });
      return;
    }

    setIsSubmitting(true);
    try {
      // Section 8: Automatically refresh attendance data right before submitting the report
      let latestSynced: AttendanceDailyRecord | null = liveRecord;
      if (selectedBranchObj?.attendanceBranchId) {
        const refreshed = await triggerBranchSync(true);
        if (refreshed) {
          latestSynced = refreshed;
        }
      }

      const finalEval = evaluateReconciliation({
        actualAttending: parsedAttending,
        actualAbsent: parsedAbsent,
        branch: selectedBranchObj,
        liveAttendance: latestSynced,
        savedSnapshot: latestSynced ? null : existingReport?.attendanceSnapshot || null,
      });

      // Section 6: Require discrepancyReason and remediationPlan when there is a discrepancy
      if (finalEval.requiresExplanation) {
        if (!discrepancyReason.trim() || !remediationPlan.trim()) {
          setFeedbackMsg({
            type: 'error',
            text: 'Số liệu thực tế đang chênh lệch so với dữ liệu điểm danh trên phần mềm. Vui lòng nhập đầy đủ "Nguyên nhân chênh lệch" và "Phương án xử lý" trước khi gửi báo cáo.',
          });
          setIsSubmitting(false);
          return;
        }
      }

      const docId = `${selectedDate}_${branchCode}`;
      const docRef = doc(db, 'daily_reports', docId);

      // Verify authoritative remote state so concurrent/rapid submits never violate
      // Firestore update immutability rules (createdAt / attendanceSnapshot).
      let authoritativeExisting: DailyReport | undefined = existingReport;
      try {
        const remoteSnap = await getDoc(docRef);
        if (remoteSnap.exists()) {
          authoritativeExisting = {
            id: remoteSnap.id,
            ...(remoteSnap.data() as Omit<DailyReport, 'id'>),
          };
        }
      } catch {
        // Fallback to local existingReport snapshot if offline
      }

      const branchName = (selectedBranchObj?.branchName || branchCode).slice(0, 100);
      const cleanSoftwareNotes = (
        softwareDeploymentNotes.trim() ||
        'Đã cập nhật đầy đủ sĩ số và điểm danh học sinh trên phần mềm.'
      ).slice(0, 1000);
      const cleanGeneralNotes = (
        generalNotes.trim() || 'Không phát sinh theo phiếu báo cáo.'
      ).slice(0, 1000);
      const cleanAuthorName = (
        authorName.trim() || user?.displayName || 'Quản lý cơ sở'
      ).slice(0, 120);
      const effectiveAuthorUid =
        user?.uid || authoritativeExisting?.authorUid || `reporter-${branchCode}`;

      // Section 9: Preserve original historical attendanceSnapshot if already saved on existing report,
      // or attach the newly captured snapshot at submission time.
      const snapshotToStore: AttendanceSnapshot | undefined =
        authoritativeExisting?.attendanceSnapshot
          ? authoritativeExisting.attendanceSnapshot
          : latestSynced && String(latestSynced.attendanceBranchId || '').trim() !== ''
          ? toCleanSnapshot(latestSynced)
          : undefined;

      // Ensure classRows reflects freshest read-only app attendance before persisting
      const mergedClassIncidentReport: ClassIncidentReport = {
        ...classIncidentReport,
        classRows: mergeClassRowsWithLive(
          classIncidentReport.classRows,
          latestSynced?.classSummaries
        ),
      };
      const cleanClassIncidentReport = sanitizeClassIncidentReport(
        mergedClassIncidentReport,
        selectedDate
      );
      const shouldIncludeClassIncidentReport =
        cleanClassIncidentReport.classRows.length > 0 ||
        cleanClassIncidentReport.incidents.length > 0 ||
        Boolean(cleanClassIncidentReport.parentSignature) ||
        cleanClassIncidentReport.boardSupportRequests !== '' ||
        Boolean(authoritativeExisting?.classIncidentReport);

      // Derive legacy summary fields from the unified ClassIncidentReport so there is zero duplication
      const classFacilityIncidents = cleanClassIncidentReport.incidents.filter(
        (i) => i.category === 'class_facility'
      );
      const cleanTeacherNotes = (
        classFacilityIncidents.length > 0
          ? classFacilityIncidents
              .map(
                (i) =>
                  `Lớp ${i.className} (${i.studentName}): ${i.issueDescription} — Đề xuất: ${i.proposedPlan}`
              )
              .join('; ')
          : 'Không phát sinh về tình hình giáo viên hoặc công việc trong ngày.'
      ).slice(0, 1000);

      const cleanIssues = (
        cleanClassIncidentReport.boardSupportRequests ||
        'Không có khó khăn hoặc đề xuất mới cần xử lý.'
      ).slice(0, 1000);

      const effectiveHasUrgentIssue =
        hasUrgentIssue ||
        cleanClassIncidentReport.incidents.some((i) => i.isUrgentEscalation);

      const payload: Record<string, any> = {
        reportDate: selectedDate,
        branchCode,
        branchName,
        attendingCount: parsedAttending,
        absentCount: parsedAbsent,
        ...(snapshotToStore
          ? {
              softwareStudentCount: snapshotToStore.totalRecorded,
              attendanceSnapshot: snapshotToStore,
            }
          : authoritativeExisting?.softwareStudentCount !== undefined
          ? { softwareStudentCount: authoritativeExisting.softwareStudentCount }
          : {}),
        ...(discrepancyReason.trim()
          ? { discrepancyReason: discrepancyReason.trim().slice(0, 1000) }
          : {}),
        ...(remediationPlan.trim()
          ? { remediationPlan: remediationPlan.trim().slice(0, 1000) }
          : {}),
        ...(shouldIncludeClassIncidentReport
          ? { classIncidentReport: cleanClassIncidentReport }
          : {}),
        softwareDeploymentNotes: cleanSoftwareNotes,
        generalNotes: cleanGeneralNotes,
        teacherWorkNotes: cleanTeacherNotes,
        issuesAndProposals: cleanIssues,
        hasUrgentIssue: effectiveHasUrgentIssue,
        authorUid: effectiveAuthorUid,
        authorName: cleanAuthorName,
        createdAt: authoritativeExisting?.createdAt
          ? authoritativeExisting.createdAt
          : serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      await setDoc(docRef, payload);
      setFeedbackMsg({
        type: 'success',
        text: `Đã lưu phiếu báo cáo và bản chụp đối soát cơ sở ${branchName} ngày ${formatDateVN(
          selectedDate
        )} lên hệ thống BGĐ.`,
      });
      if (onSuccessSubmit) {
        onSuccessSubmit();
      }
    } catch (error) {
      const errMessage =
        error instanceof Error ? error.message : 'Không thể lưu phiếu báo cáo lên hệ thống.';
      setFeedbackMsg({
        type: 'error',
        text: `Không thể gửi báo cáo (${errMessage}). Vui lòng thử lại hoặc liên hệ Quản trị viên.`,
      });
      try {
        handleFirestoreError(
          error,
          existingReport ? OperationType.UPDATE : OperationType.CREATE,
          `daily_reports/${selectedDate}_${branchCode}`
        );
      } catch {
        // Error details already logged to console and displayed in UI banner
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const renderReconciliationBadge = () => {
    switch (reconciliation.status) {
      case 'matched':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md px-2.5 py-1">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
            <span>{reconciliation.statusLabel}</span>
          </span>
        );
      case 'mismatched':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-300 rounded-md px-2.5 py-1">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-700" />
            <span>{reconciliation.statusLabel}</span>
          </span>
        );
      case 'incomplete_attendance':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-900 bg-blue-50 border border-blue-200 rounded-md px-2.5 py-1">
            <Clock className="w-3.5 h-3.5 text-blue-700" />
            <span>{reconciliation.statusLabel}</span>
          </span>
        );
      case 'unlinked':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 bg-slate-100 border border-slate-300 rounded-md px-2.5 py-1">
            <Link2Off className="w-3.5 h-3.5 text-slate-600" />
            <span>{reconciliation.statusLabel}</span>
          </span>
        );
      case 'connection_error':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-800 bg-red-50 border border-red-200 rounded-md px-2.5 py-1">
            <AlertCircle className="w-3.5 h-3.5 text-red-700" />
            <span>{reconciliation.statusLabel}</span>
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 bg-slate-100 border border-slate-200 rounded-md px-2.5 py-1">
            <Clock className="w-3.5 h-3.5 text-slate-500" />
            <span>{reconciliation.statusLabel}</span>
          </span>
        );
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-8 items-start">
      {/* Left Sidebar: Quick Branch Selector */}
      <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3.5 mb-3.5 border-b border-slate-100">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Chọn nhanh cơ sở báo cáo
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Ngày {formatDateVN(selectedDate)} · Đã nộp {reportsForDate.length}/
              {activeBranches.length} cơ sở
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

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-1 gap-2 lg:gap-0 lg:divide-y lg:divide-slate-100 lg:border lg:border-slate-200 lg:rounded-lg overflow-hidden">
          {activeBranches.map((branch) => {
            const report = reportsForDate.find((r) => r.branchCode === branch.branchCode);
            const branchAtt = attendanceByBranch[branch.branchCode] || report?.attendanceSnapshot;
            const isSelected = branch.branchCode === branchCode;
            const actualCount = report ? getActualTotalStudents(report) : null;
            const swCount = branchAtt ? branchAtt.totalRecorded : null;

            return (
              <button
                key={branch.branchCode}
                type="button"
                onClick={() => setBranchCode(branch.branchCode)}
                className={`min-h-[50px] w-full text-left px-3 py-2.5 flex flex-col lg:flex-row lg:items-center justify-between rounded-lg lg:rounded-none border lg:border-0 transition-colors cursor-pointer ${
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
                    TT: {actualCount !== null ? formatNumberVN(actualCount) : '—'} · PM:{' '}
                    {swCount !== null ? formatNumberVN(swCount) : '—'}
                  </div>
                </div>

                <div className="shrink-0 mt-1 lg:mt-0">
                  {report ? (
                    <span
                      className={`text-[11px] font-medium ${
                        isSelected
                          ? 'text-emerald-200 lg:text-emerald-700'
                          : 'text-emerald-700'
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

      {/* Right Column: Upgraded Submission & Reconciliation Form */}
      <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-4 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 mb-5 border-b border-slate-200">
          <div>
            <div className="text-xs text-slate-500 mb-0.5">
              Hệ thống giáo dục Chất lượng cao Việt Bắc · Phiếu báo cáo & Đối soát điểm danh
            </div>
            <h1 className="text-lg sm:text-xl font-bold text-slate-900">
              {existingReport
                ? `Cập nhật báo cáo: Cơ sở ${selectedBranchObj?.branchName || branchCode}`
                : `Gửi báo cáo cuối ngày: Cơ sở ${selectedBranchObj?.branchName || branchCode}`}
            </h1>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => triggerBranchSync(true)}
              disabled={isSyncing || !selectedBranchObj?.attendanceBranchId}
              className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-950 bg-blue-50 hover:bg-blue-100 border border-blue-200 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
              title="Đồng bộ dữ liệu điểm danh mới nhất từ phần mềm"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>{isSyncing ? 'Đang đồng bộ...' : 'Làm mới điểm danh'}</span>
            </button>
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

          {/* GROUP A & GROUP B SPLIT PANEL (Section 5) */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* NHÓM A — Số liệu thực tế do quản lý nhập */}
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3.5">
              <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-blue-900">
                    Nhóm A · Quản lý cơ sở nhập
                  </div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Số liệu thực tế tại cơ sở
                  </h3>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Số lượt HS đi học thực tế <span className="text-red-600">*</span>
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
                    className="min-h-[44px] w-full text-base font-mono font-bold border border-slate-300 rounded-lg px-3 py-2 bg-white text-emerald-900 focus:outline-none focus:border-blue-800"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Số lượt HS nghỉ thực tế <span className="text-red-600">*</span>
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
                    className="min-h-[44px] w-full text-base font-mono font-bold border border-slate-300 rounded-lg px-3 py-2 bg-white text-amber-900 focus:outline-none focus:border-blue-800"
                  />
                </div>
              </div>

              <div className="p-2.5 bg-blue-50/70 border border-blue-200/80 rounded-lg text-[11px] text-blue-950 leading-relaxed">
                <strong>Lưu ý:</strong> Số lượt đi học thực tế đã bao gồm <strong>học chính (C)</strong>, <strong>học bù (B)</strong> và <strong>học tăng cường (TC)</strong>. Người báo cáo không cần nhập riêng số học sinh tăng cường (hệ thống tự động lấy từ phần mềm).
              </div>

              <div className="p-3 bg-white border border-slate-200 rounded-lg flex items-center justify-between">
                <span className="text-xs font-medium text-slate-600">
                  Tổng lượt học sinh thực tế (Đi học + Nghỉ):
                </span>
                <span className="font-mono font-bold text-base text-slate-950">
                  {attendingCount.trim() === '' && absentCount.trim() === ''
                    ? '—'
                    : `${formatNumberVN(actualTotalPreview)} lượt`}
                </span>
              </div>
            </div>

            {/* NHÓM B — Số liệu tự động từ phần mềm (Read-only) */}
            <div className="p-4 bg-blue-50/40 border border-blue-200/80 rounded-xl space-y-3">
              <div className="flex items-center justify-between border-b border-blue-200/70 pb-2.5">
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-blue-900">
                    Nhóm B · Tự động từ phần mềm (Chỉ xem)
                  </div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Dữ liệu điểm danh trên hệ thống
                  </h3>
                </div>
                {selectedBranchObj?.attendanceBranchId ? (
                  <span className="text-[11px] font-mono text-blue-900 bg-blue-100/80 px-2 py-0.5 rounded">
                    ID #{selectedBranchObj.attendanceBranchId}
                  </span>
                ) : (
                  <span className="text-[11px] font-medium text-amber-800 bg-amber-100 px-2 py-0.5 rounded">
                    Chưa liên kết ID
                  </span>
                )}
              </div>

              {!selectedBranchObj?.attendanceBranchId && !activeMetricsForForm ? (
                <div className="py-5 text-center space-y-1.5 text-xs text-slate-600">
                  <Link2Off className="w-6 h-6 text-slate-400 mx-auto" />
                  <div className="font-semibold text-slate-800">Chưa liên kết cơ sở</div>
                  <p className="text-[11px] text-slate-500">
                    Quản trị viên cần liên kết cơ sở {selectedBranchObj?.branchName} với ID cơ sở trên phần mềm điểm danh trong mục Danh sách cơ sở.
                  </p>
                </div>
              ) : !activeMetricsForForm ? (
                <div className="py-5 text-center space-y-1.5 text-xs text-slate-600">
                  <Clock className="w-6 h-6 text-slate-400 mx-auto" />
                  <div className="font-semibold text-slate-800">
                    {syncError ? 'Lỗi kết nối máy chủ điểm danh' : 'Dữ liệu chưa được cập nhật'}
                  </div>
                  <p className="text-[11px] text-slate-500">
                    {syncError ||
                      'Chưa có bản ghi đồng bộ cho cơ sở và ngày báo cáo này. Nhấn "Làm mới điểm danh" để tải lại.'}
                  </p>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                    <div className="bg-white border border-blue-200/70 rounded-lg p-2">
                      <div className="text-[11px] text-slate-500">Học chính (C)</div>
                      <div className="font-mono font-bold text-sm text-slate-900 mt-0.5">
                        {formatNumberVN(activeMetricsForForm.present)}
                      </div>
                    </div>
                    <div className="bg-white border border-blue-200/70 rounded-lg p-2">
                      <div className="text-[11px] text-slate-500">Học bù (B)</div>
                      <div className="font-mono font-bold text-sm text-slate-900 mt-0.5">
                        {formatNumberVN(activeMetricsForForm.makeup)}
                      </div>
                    </div>
                    <div className="bg-white border border-blue-200/70 rounded-lg p-2">
                      <div className="text-[11px] text-slate-500">Học tăng cường (TC)</div>
                      <div className="font-mono font-bold text-sm text-blue-950 mt-0.5">
                        {formatNumberVN(activeMetricsForForm.supplementary)}
                      </div>
                    </div>
                    <div className="bg-emerald-50/80 border border-emerald-200 rounded-lg p-2">
                      <div className="text-[11px] font-medium text-emerald-800">
                        Tổng đi học (C+B+TC)
                      </div>
                      <div className="font-mono font-bold text-sm text-emerald-950 mt-0.5">
                        {formatNumberVN(activeMetricsForForm.totalAttending)}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-center">
                    <div className="bg-amber-50/70 border border-amber-200 rounded-lg p-2">
                      <div className="text-[11px] font-medium text-amber-900">Tổng nghỉ</div>
                      <div className="font-mono font-bold text-sm text-amber-950 mt-0.5">
                        {formatNumberVN(activeMetricsForForm.absent)}
                      </div>
                      <div className="text-[10px] text-amber-800 mt-0.5">
                        Phép: {formatNumberVN(activeMetricsForForm.excusedAbsent)} · KLL:{' '}
                        {formatNumberVN(activeMetricsForForm.unreachable)}
                      </div>
                    </div>

                    <div className="bg-white border border-blue-200/70 rounded-lg p-2">
                      <div className="text-[11px] text-slate-500">Tổng đã ghi nhận</div>
                      <div className="font-mono font-bold text-sm text-slate-900 mt-0.5">
                        {formatNumberVN(activeMetricsForForm.totalRecorded)}
                      </div>
                      <div className="text-[10px] text-slate-400 mt-0.5">
                        C + B + TC + Nghỉ
                      </div>
                    </div>

                    <div
                      className={`border rounded-lg p-2 ${
                        activeMetricsForForm.unmarkedCount > 0 ||
                        activeMetricsForForm.unmarkedStatus === 'unknown'
                          ? 'bg-red-50/80 border-red-200 text-red-900'
                          : 'bg-white border-blue-200/70 text-slate-900'
                      }`}
                    >
                      <div className="text-[11px] font-medium">Chưa điểm danh</div>
                      <div className="font-mono font-bold text-sm mt-0.5">
                        {activeMetricsForForm.unmarkedStatus === 'unknown'
                          ? activeMetricsForForm.unmarkedCount > 0
                            ? `${formatNumberVN(activeMetricsForForm.unmarkedCount)}+ (Chưa XĐ)`
                            : 'Chưa XĐ'
                          : formatNumberVN(activeMetricsForForm.unmarkedCount)}
                      </div>
                      <div className="text-[10px] opacity-80 mt-0.5">
                        Sắp diễn ra: {formatNumberVN(activeMetricsForForm.upcomingSessions)} ca
                      </div>
                    </div>
                  </div>

                  {(() => {
                    const recalc = getRecalculatedSnapshotMetrics(activeMetricsForForm);
                    if (recalc.isLegacyFormula && recalc.supplementary > 0) {
                      return (
                        <div className="p-2 bg-slate-100 border border-slate-200 rounded-lg text-[11px] text-slate-700">
                          Bản ghi lịch sử lưu theo công thức cũ (C+B). Tính lại theo công thức mới (C+B+TC):{' '}
                          <strong className="font-mono">{formatNumberVN(recalc.totalAttending)}</strong> lượt đi học /{' '}
                          <strong className="font-mono">{formatNumberVN(recalc.totalRecorded)}</strong> lượt đã ghi nhận.
                        </div>
                      );
                    }
                    return null;
                  })()}

                  <div className="flex items-center justify-between text-[11px] text-slate-500 pt-1">
                    <span>Cập nhật gần nhất:</span>
                    <span className="font-mono text-slate-700">
                      {formatDateTimeVN(activeMetricsForForm.syncedAt)}
                    </span>
                  </div>
                </>
              )}

              {/* Stale Data Warning when API fails but cached data is retained (Section 8) */}
              {(liveRecord?.isStale || (syncError && activeMetricsForForm)) && (
                <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-lg text-[11px] text-amber-900 flex items-start gap-2">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
                  <div>
                    <strong>Cảnh báo dữ liệu chưa mới nhất:</strong> Không thể kết nối máy chủ điểm danh ({liveRecord?.errorMessage || syncError}). Hệ thống đang giữ nguyên số liệu đồng bộ gần nhất lúc{' '}
                    <span className="font-mono">
                      {formatDateTimeVN(activeMetricsForForm?.syncedAt)}
                    </span>
                    .
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Section 9: Post-Submission Attendance Change Warning & Snapshot Comparison */}
          {snapshotChangedAfterSubmit && existingReport?.attendanceSnapshot && liveRecord && (
            <div className="p-3.5 bg-amber-50 border border-amber-300 rounded-xl space-y-2 text-xs text-amber-950">
              <div className="flex items-center gap-2 font-bold">
                <History className="w-4 h-4 text-amber-800 shrink-0" />
                <span>
                  Cảnh báo: Dữ liệu điểm danh trên phần mềm đã thay đổi sau thời điểm gửi báo cáo!
                </span>
              </div>
              <p className="text-amber-900 leading-relaxed">
                Bản ghi lịch sử tại thời điểm gửi báo cáo được giữ nguyên không ghi đè. Dưới đây là so sánh giữa số liệu tại thời điểm gửi và số liệu mới nhất trên phần mềm:
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1 font-mono text-[11px]">
                <div className="bg-white border border-amber-200 rounded-lg p-2.5">
                  <div className="font-sans font-semibold text-slate-700 mb-1">
                    1. Tại thời điểm gửi báo cáo ({formatDateTimeVN(existingReport.attendanceSnapshot.syncedAt)})
                  </div>
                  <div>
                    Đi học (C+B+TC):{' '}
                    <strong>{formatNumberVN(existingReport.attendanceSnapshot.totalAttending)}</strong>{' '}
                    (C: {existingReport.attendanceSnapshot.present}, B:{' '}
                    {existingReport.attendanceSnapshot.makeup}, TC:{' '}
                    {existingReport.attendanceSnapshot.supplementary}) · Nghỉ:{' '}
                    <strong>{formatNumberVN(existingReport.attendanceSnapshot.absent)}</strong> · Chưa ĐD:{' '}
                    <strong>
                      {existingReport.attendanceSnapshot.unmarkedStatus === 'unknown'
                        ? existingReport.attendanceSnapshot.unmarkedCount > 0
                          ? `${formatNumberVN(existingReport.attendanceSnapshot.unmarkedCount)}+ (Chưa XĐ)`
                          : 'Chưa XĐ'
                        : formatNumberVN(existingReport.attendanceSnapshot.unmarkedCount)}
                    </strong>
                  </div>
                  {(() => {
                    const recalc = getRecalculatedSnapshotMetrics(existingReport.attendanceSnapshot);
                    if (recalc.isLegacyFormula && recalc.supplementary > 0) {
                      return (
                        <div className="font-sans text-[10px] text-slate-500 mt-1">
                          Tính lại C+B+TC: {formatNumberVN(recalc.totalAttending)} lượt đi học
                        </div>
                      );
                    }
                    return null;
                  })()}
                </div>
                <div className="bg-white border border-blue-200 rounded-lg p-2.5">
                  <div className="font-sans font-semibold text-blue-900 mb-1">
                    2. Số liệu mới nhất ({formatDateTimeVN(liveRecord.syncedAt)})
                  </div>
                  <div>
                    Đi học (C+B+TC): <strong>{formatNumberVN(liveRecord.totalAttending)}</strong> (C:{' '}
                    {liveRecord.present}, B: {liveRecord.makeup}, TC: {liveRecord.supplementary}) · Nghỉ:{' '}
                    <strong>{formatNumberVN(liveRecord.absent)}</strong> · Chưa ĐD:{' '}
                    <strong>
                      {liveRecord.unmarkedStatus === 'unknown'
                        ? liveRecord.unmarkedCount > 0
                          ? `${formatNumberVN(liveRecord.unmarkedCount)}+ (Chưa XĐ)`
                          : 'Chưa XĐ'
                        : formatNumberVN(liveRecord.unmarkedCount)}
                    </strong>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* SECTION 6: BẢNG ĐỐI SOÁT SỐ LIỆU TỰ ĐỘNG */}
          <div className="p-4 bg-white border border-slate-200 rounded-xl space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                  Bảng đối soát số liệu (Thực tế vs Phần mềm)
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Kiểm tra độc lập số đi học và số nghỉ. Chỉ đánh giá "Số liệu khớp" khi cả số đi học, số nghỉ đều khớp và đã điểm danh đầy đủ.
                </p>
              </div>
              {renderReconciliationBadge()}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="p-3 bg-slate-50 border border-slate-200/80 rounded-lg flex items-center justify-between">
                <span className="text-slate-600">Chênh lệch số đi học (TT - PM):</span>
                <span
                  className={`font-mono font-bold text-sm ${
                    reconciliation.attendingDiff === 0
                      ? 'text-emerald-700'
                      : reconciliation.attendingDiff === null
                      ? 'text-slate-400'
                      : 'text-amber-800'
                  }`}
                >
                  {formatSignedDiffVN(reconciliation.attendingDiff)}
                </span>
              </div>

              <div className="p-3 bg-slate-50 border border-slate-200/80 rounded-lg flex items-center justify-between">
                <span className="text-slate-600">Chênh lệch số nghỉ (TT - PM):</span>
                <span
                  className={`font-mono font-bold text-sm ${
                    reconciliation.absentDiff === 0
                      ? 'text-emerald-700'
                      : reconciliation.absentDiff === null
                      ? 'text-slate-400'
                      : 'text-amber-800'
                  }`}
                >
                  {formatSignedDiffVN(reconciliation.absentDiff)}
                </span>
              </div>

              <div className="p-3 bg-slate-50 border border-slate-200/80 rounded-lg flex items-center justify-between">
                <span className="text-slate-600">Chênh lệch tổng số HS:</span>
                <span
                  className={`font-mono font-bold text-sm ${
                    reconciliation.totalDiff === 0
                      ? 'text-emerald-700'
                      : reconciliation.totalDiff === null
                      ? 'text-slate-400'
                      : 'text-amber-800'
                  }`}
                >
                  {formatSignedDiffVN(reconciliation.totalDiff)}
                </span>
              </div>
            </div>

            {/* Mandatory Discrepancy Reason & Remediation Plan when mismatched */}
            {(reconciliation.requiresExplanation ||
              discrepancyReason.trim() !== '' ||
              remediationPlan.trim() !== '') && (
              <div className="p-3.5 bg-amber-50/70 border border-amber-200 rounded-lg space-y-3">
                <div className="text-xs font-semibold text-amber-950 flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                  <span>
                    Giải trình chênh lệch số liệu điểm danh{' '}
                    {reconciliation.requiresExplanation ? '(Bắt buộc khi có chênh lệch)' : ''}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-800 mb-1">
                      Nguyên nhân chênh lệch{' '}
                      {reconciliation.requiresExplanation && (
                        <span className="text-red-600">*</span>
                      )}
                    </label>
                    <textarea
                      rows={2}
                      value={discrepancyReason}
                      onChange={(e) => setDiscrepancyReason(e.target.value)}
                      required={reconciliation.requiresExplanation}
                      maxLength={1000}
                      placeholder="VD: Có 02 học sinh mới đi học buổi đầu chưa kịp tạo mã trên phần mềm..."
                      className="w-full text-xs sm:text-sm border border-amber-300 rounded-lg px-3 py-2 bg-white text-slate-900 focus:outline-none focus:border-blue-800"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-800 mb-1">
                      Phương án xử lý{' '}
                      {reconciliation.requiresExplanation && (
                        <span className="text-red-600">*</span>
                      )}
                    </label>
                    <textarea
                      rows={2}
                      value={remediationPlan}
                      onChange={(e) => setRemediationPlan(e.target.value)}
                      required={reconciliation.requiresExplanation}
                      maxLength={1000}
                      placeholder="VD: Giáo vụ hoàn tất nhập hồ sơ và điểm danh bổ sung trước 09h00 sáng mai..."
                      className="w-full text-xs sm:text-sm border border-amber-300 rounded-lg px-3 py-2 bg-white text-slate-900 focus:outline-none focus:border-blue-800"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* SECTION 7: BÁO CÁO TÌNH HÌNH LỚP HỌC & SỰ VỤ CỦA TỪNG LỚP */}
          <ClassIncidentReportSection
            reportDate={selectedDate}
            value={classIncidentReport}
            onChange={setClassIncidentReport}
            liveClassSummaries={liveRecord?.classSummaries}
            defaultOwnerName={authorName}
            carriedOverSourceDate={carriedOverSourceDate}
            availableCarryOverCount={pendingCarryOver.incidents.length}
            availableCarryOverDate={pendingCarryOver.sourceDate}
            onImportCarryOver={handleImportCarryOver}
            hasUrgentIssue={hasUrgentIssue}
            onHasUrgentIssueChange={setHasUrgentIssue}
          />

          {/* Narrative Fields */}
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-slate-800">
                Công việc triển khai phần mềm & Ghi chú chung cơ sở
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
                ? 'Phiếu này đã được gửi trước đó. Nhấn lưu để cập nhật số liệu thực tế và giải trình.'
                : 'Hệ thống sẽ tự động làm mới điểm danh lần cuối và lưu bản chụp đối soát khi gửi.'}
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
                  <span>{isSubmitting ? 'Đang đồng bộ & gửi...' : 'Gửi báo cáo lên BGĐ'}</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
