import React, { useState } from 'react';
import {
  AttendanceClassSummary,
  CLASS_INCIDENT_CATEGORIES,
  CLASS_INCIDENT_STATUS_LABELS,
  ClassDailyStatusRow,
  ClassIncidentCategory,
  ClassIncidentItem,
  ClassIncidentReport,
  ClassIncidentStatus,
  ParentSignatureMetrics,
  computeClassIncidentSummary,
  formatDateVN,
  getEffectiveIncidentStatus,
} from '../types';
import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  ClipboardList,
  Clock,
  Info,
  PenTool,
  Plus,
  RotateCcw,
  ShieldAlert,
  Trash2,
} from 'lucide-react';

interface ClassIncidentReportSectionProps {
  reportDate: string;
  value: ClassIncidentReport;
  onChange: (next: ClassIncidentReport) => void;
  liveClassSummaries?: AttendanceClassSummary[];
  defaultOwnerName: string;
  carriedOverSourceDate: string | null;
  availableCarryOverCount?: number;
  availableCarryOverDate?: string | null;
  onImportCarryOver?: () => void;
  hasUrgentIssue?: boolean;
  onHasUrgentIssueChange?: (checked: boolean) => void;
}

export const ClassIncidentReportSection: React.FC<ClassIncidentReportSectionProps> = ({
  reportDate,
  value,
  onChange,
  liveClassSummaries = [],
  defaultOwnerName,
  carriedOverSourceDate,
  availableCarryOverCount = 0,
  availableCarryOverDate = null,
  onImportCarryOver,
  hasUrgentIssue = false,
  onHasUrgentIssueChange,
}) => {
  const [showGuidelines, setShowGuidelines] = useState(false);

  const summary = computeClassIncidentSummary(value.incidents, reportDate);

  const liveByClassId = new Map<string, AttendanceClassSummary>();
  for (const c of liveClassSummaries) {
    liveByClassId.set(c.classId, c);
  }

  const updateReport = (partial: Partial<ClassIncidentReport>) => {
    const nextIncidents = partial.incidents ?? value.incidents;
    onChange({
      ...value,
      ...partial,
      summary: computeClassIncidentSummary(nextIncidents, reportDate),
    });
  };

  const handleClassAnomalyChange = (classId: string, anomalyNote: string) => {
    const nextRows = value.classRows.map((row) =>
      row.classId === classId ? { ...row, anomalyNote } : row
    );
    updateReport({ classRows: nextRows });
  };

  const handleManualClassFieldChange = (
    classId: string,
    field: 'className' | 'subjectName' | 'teacherName' | 'attendingCount' | 'totalStudents',
    rawVal: string
  ) => {
    const nextRows = value.classRows.map((row) => {
      if (row.classId !== classId || row.source !== 'manual') return row;
      if (field === 'attendingCount' || field === 'totalStudents') {
        const parsed = Math.max(0, parseInt(rawVal, 10) || 0);
        return { ...row, [field]: parsed };
      }
      return { ...row, [field]: rawVal };
    });
    updateReport({ classRows: nextRows });
  };

  const handleAddManualClassRow = () => {
    if (value.classRows.length >= 80) return;
    const newRow: ClassDailyStatusRow = {
      classId: `manual_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      className: '',
      subjectName: '',
      teacherName: '',
      attendingCount: 0,
      totalStudents: 0,
      source: 'manual',
      anomalyNote: '',
    };
    updateReport({ classRows: [...value.classRows, newRow] });
  };

  const handleRemoveManualClassRow = (classId: string) => {
    updateReport({
      classRows: value.classRows.filter((r) => !(r.classId === classId && r.source === 'manual')),
    });
  };

  const handleAddIncident = (
    category: ClassIncidentCategory,
    prefillClassName = ''
  ) => {
    if (value.incidents.length >= 50) return;
    const newIncident: ClassIncidentItem = {
      id: `inc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      category,
      className: prefillClassName,
      studentName: category === 'class_facility' ? 'Cả lớp / Giáo viên' : '',
      issueDescription: '',
      occurrenceCount: 1,
      actionsTaken: '',
      parentFeedback: '',
      proposedPlan: '',
      owner: defaultOwnerName || 'Quản lý cơ sở',
      dueDate: reportDate,
      status: 'new',
      isUrgentEscalation: false,
    };
    updateReport({ incidents: [...value.incidents, newIncident] });
  };

  const handleUpdateIncident = (id: string, patch: Partial<ClassIncidentItem>) => {
    const nextIncidents = value.incidents.map((item) =>
      item.id === id ? { ...item, ...patch } : item
    );
    updateReport({ incidents: nextIncidents });
  };

  const handleRemoveIncident = (id: string) => {
    updateReport({
      incidents: value.incidents.filter((item) => item.id !== id),
    });
  };

  const handleParentSignatureChange = (
    field: 'signedCount' | 'totalCount' | 'ratePercent' | 'note',
    rawVal: string
  ) => {
    const current: ParentSignatureMetrics = value.parentSignature || { ratePercent: null };
    const next: ParentSignatureMetrics = { ...current };

    if (field === 'note') {
      next.note = rawVal;
    } else if (field === 'signedCount' || field === 'totalCount') {
      if (rawVal.trim() === '') {
        delete next[field];
      } else {
        const parsed = Math.max(0, Math.min(50000, parseInt(rawVal, 10) || 0));
        next[field] = parsed;
      }
      if (
        typeof next.signedCount === 'number' &&
        typeof next.totalCount === 'number' &&
        next.totalCount > 0
      ) {
        next.ratePercent = Math.min(
          100,
          Math.max(0, Math.round((next.signedCount / next.totalCount) * 1000) / 10)
        );
      } else if (next.signedCount === undefined && next.totalCount === undefined) {
        next.ratePercent = null;
      }
    } else if (field === 'ratePercent') {
      if (rawVal.trim() === '') {
        next.ratePercent = null;
      } else {
        const parsed = parseFloat(rawVal);
        if (!Number.isNaN(parsed)) {
          next.ratePercent = Math.min(100, Math.max(0, Math.round(parsed * 10) / 10));
        }
      }
    }

    const isEmpty =
      next.signedCount === undefined &&
      next.totalCount === undefined &&
      next.ratePercent === null &&
      !(next.note && next.note.trim());

    updateReport({ parentSignature: isEmpty ? undefined : next });
  };

  const parentSig = value.parentSignature;
  const sigRateValue =
    parentSig && typeof parentSig.ratePercent === 'number' ? parentSig.ratePercent : null;

  const classNameSuggestions = Array.from(
    new Set(
      value.classRows
        .map((r) => r.className.trim())
        .filter(Boolean)
    )
  );

  return (
    <div className="p-4 sm:p-5 bg-slate-50/70 border border-slate-200 rounded-xl space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2 pb-3 border-b border-slate-200">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-blue-900 flex items-center gap-1.5">
            <ClipboardList className="w-3.5 h-3.5" />
            <span>Báo cáo hằng ngày của Quản lý cơ sở</span>
          </div>
          <h3 className="text-sm sm:text-base font-bold text-slate-950 mt-0.5">
            Tình hình từng lớp & Báo cáo sự vụ lớp học
          </h3>
          <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
            Tổng hợp tình hình sĩ số theo lớp (lấy từ phần mềm điểm danh, không nhập lại) và tất cả sự vụ kèm đề xuất phương án xử lý của quản lý.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowGuidelines((prev) => !prev)}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-blue-900 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors cursor-pointer shrink-0 self-start"
        >
          <BookOpen className="w-3.5 h-3.5" />
          <span>{showGuidelines ? 'Ẩn quy định phân loại' : 'Xem quy định 6 nhóm sự vụ'}</span>
        </button>
      </div>

      {/* SLA / Urgent Escalation Reminder */}
      <div className="p-3 bg-red-50/70 border border-red-200/90 rounded-lg flex items-start gap-2.5 text-xs text-red-950">
        <ShieldAlert className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
        <div className="leading-relaxed">
          <strong>Nguyên tắc ghi nhận & báo khẩn:</strong> Giáo viên ghi nhận sau mỗi buổi dạy, quản lý kiểm tra và tổng hợp. Riêng{' '}
          <strong>khiếu nại lớn hoặc giáo viên vi phạm phải báo trong vòng 2 giờ</strong>; việc{' '}
          <strong>mất an toàn học sinh phải báo ngay lập tức</strong>, không chờ báo cáo cuối ngày.
        </div>
      </div>

      {/* Collapsible 6-Category Guideline Reference */}
      {showGuidelines && (
        <div className="p-3.5 bg-white border border-blue-200 rounded-lg space-y-2.5 text-xs">
          <div className="font-bold text-slate-900 flex items-center gap-1.5">
            <Info className="w-4 h-4 text-blue-800" />
            <span>Quy định các nhóm sự vụ phải báo cáo & luôn kèm đề xuất phương án xử lý</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {CLASS_INCIDENT_CATEGORIES.map((cat) => (
              <div
                key={cat.key}
                className="p-2.5 bg-slate-50 border border-slate-200/80 rounded-lg"
              >
                <div className="font-semibold text-blue-950">{cat.label}</div>
                <p className="text-[11px] text-slate-700 mt-0.5 leading-relaxed">
                  {cat.guideline}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 1. Đầu báo cáo: Thống kê số sự vụ (Mới / Đang xử lý / Quá hạn / Đã xong) */}
      <div>
        <div className="text-xs font-semibold text-slate-800 mb-2">
          1. Tổng hợp nhanh sự vụ đầu báo cáo (tự động tính)
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <div className="bg-white border border-blue-200 rounded-lg p-2.5 text-center">
            <div className="text-[11px] text-slate-600">Sự vụ mới</div>
            <div className="font-mono font-bold text-lg text-blue-900 mt-0.5">
              {summary.newCount}
            </div>
          </div>
          <div className="bg-white border border-amber-200 rounded-lg p-2.5 text-center">
            <div className="text-[11px] text-slate-600">Đang xử lý</div>
            <div className="font-mono font-bold text-lg text-amber-800 mt-0.5">
              {summary.inProgressCount}
            </div>
          </div>
          <div
            className={`border rounded-lg p-2.5 text-center ${
              summary.overdueCount > 0
                ? 'bg-red-50 border-red-300 text-red-900'
                : 'bg-white border-slate-200 text-slate-900'
            }`}
          >
            <div className="text-[11px] font-medium">Quá hạn</div>
            <div className="font-mono font-bold text-lg mt-0.5">{summary.overdueCount}</div>
          </div>
          <div className="bg-white border border-emerald-200 rounded-lg p-2.5 text-center">
            <div className="text-[11px] text-slate-600">Đã xong</div>
            <div className="font-mono font-bold text-lg text-emerald-800 mt-0.5">
              {summary.resolvedCount}
            </div>
          </div>
        </div>

        {carriedOverSourceDate && (
          <div className="mt-2.5 p-2.5 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-950 flex items-start gap-2">
            <Clock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <span>
              Hệ thống đã tự động giữ lại các sự vụ chưa xong từ báo cáo ngày{' '}
              <strong className="font-mono">{formatDateVN(carriedOverSourceDate)}</strong>. Các sự vụ đã quá hạn cần nêu rõ lý do và đề xuất phương án khác.
            </span>
          </div>
        )}

        {!carriedOverSourceDate && availableCarryOverCount > 0 && availableCarryOverDate && onImportCarryOver && (
          <div className="mt-2.5 p-2.5 bg-blue-50 border border-blue-200 rounded-lg text-xs text-blue-950 flex flex-wrap items-center justify-between gap-2">
            <span>
              Phát hiện <strong>{availableCarryOverCount} sự vụ chưa xong</strong> từ báo cáo ngày{' '}
              <strong className="font-mono">{formatDateVN(availableCarryOverDate)}</strong> chưa được đưa vào phiếu hôm nay.
            </span>
            <button
              type="button"
              onClick={onImportCarryOver}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold text-white bg-blue-900 hover:bg-blue-800 rounded-md cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Kế thừa sự vụ chưa xong</span>
            </button>
          </div>
        )}
      </div>

      {/* 2. Tình hình từng lớp trong ngày */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-semibold text-slate-800">
              2. Tình hình các lớp học trong ngày ({value.classRows.length} lớp)
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Mỗi lớp 1 dòng gồm tên lớp, môn, giáo viên, sĩ số có mặt/tổng số lấy từ phần điểm danh trên app (không nhập lại) và điểm bất thường nếu có.
            </p>
          </div>
          <button
            type="button"
            onClick={handleAddManualClassRow}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Thêm dòng lớp bổ sung</span>
          </button>
        </div>

        {value.classRows.length === 0 ? (
          <div className="p-4 bg-white border border-dashed border-slate-300 rounded-lg text-center text-xs text-slate-500">
            Chưa có danh sách lớp tự động từ app điểm danh cho ngày {formatDateVN(reportDate)} (có thể cơ sở chưa có lịch học trong ngày hoặc chưa đồng bộ). Nhấn <strong>"Làm mới điểm danh"</strong> ở trên hoặc thêm dòng lớp bổ sung nếu cần.
          </div>
        ) : (
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-100/90 text-slate-700 border-b border-slate-200">
                    <th className="px-2.5 py-2 font-semibold">Tên lớp</th>
                    <th className="px-2.5 py-2 font-semibold">Môn</th>
                    <th className="px-2.5 py-2 font-semibold">Giáo viên</th>
                    <th className="px-2.5 py-2 font-semibold text-center whitespace-nowrap">
                      Sĩ số (Có mặt/Tổng)
                    </th>
                    <th className="px-2.5 py-2 font-semibold min-w-[200px]">
                      Điểm bất thường (nếu có)
                    </th>
                    <th className="px-2 py-2 font-semibold text-right whitespace-nowrap">
                      Thao tác
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {value.classRows.map((row) => {
                    const liveMeta = liveByClassId.get(row.classId);
                    const isAppRow = row.source === 'app';
                    return (
                      <tr key={row.classId} className="hover:bg-slate-50/70">
                        <td className="px-2.5 py-2 align-middle font-semibold text-slate-900">
                          {isAppRow ? (
                            <div>
                              <span>{row.className}</span>
                              {liveMeta?.shiftLabel && (
                                <div className="text-[10px] font-mono font-normal text-slate-500">
                                  Ca: {liveMeta.shiftLabel}
                                </div>
                              )}
                            </div>
                          ) : (
                            <input
                              type="text"
                              value={row.className}
                              onChange={(e) =>
                                handleManualClassFieldChange(row.classId, 'className', e.target.value)
                              }
                              placeholder="VD: Toán 9A1"
                              maxLength={120}
                              className="w-full text-xs border border-slate-300 rounded px-2 py-1 bg-white"
                            />
                          )}
                        </td>
                        <td className="px-2.5 py-2 align-middle text-slate-700">
                          {isAppRow ? (
                            row.subjectName
                          ) : (
                            <input
                              type="text"
                              value={row.subjectName}
                              onChange={(e) =>
                                handleManualClassFieldChange(row.classId, 'subjectName', e.target.value)
                              }
                              placeholder="Môn học"
                              maxLength={100}
                              className="w-full text-xs border border-slate-300 rounded px-2 py-1 bg-white"
                            />
                          )}
                        </td>
                        <td className="px-2.5 py-2 align-middle text-slate-700">
                          {isAppRow ? (
                            row.teacherName
                          ) : (
                            <input
                              type="text"
                              value={row.teacherName}
                              onChange={(e) =>
                                handleManualClassFieldChange(row.classId, 'teacherName', e.target.value)
                              }
                              placeholder="Giáo viên"
                              maxLength={150}
                              className="w-full text-xs border border-slate-300 rounded px-2 py-1 bg-white"
                            />
                          )}
                        </td>
                        <td className="px-2.5 py-2 align-middle text-center whitespace-nowrap">
                          {isAppRow ? (
                            <div title="Sĩ số lấy tự động từ app điểm danh (chỉ xem)">
                              <span className="inline-block font-mono font-bold text-blue-950 bg-blue-50 border border-blue-200 rounded px-2 py-0.5">
                                {row.attendingCount}/{row.totalStudents}
                              </span>
                              {liveMeta && (liveMeta.absentCount > 0 || liveMeta.sessionStates.includes('missed') || liveMeta.sessionStates.includes('upcoming')) && (
                                <div className="text-[10px] text-slate-500 mt-0.5">
                                  {liveMeta.absentCount > 0 ? `Nghỉ: ${liveMeta.absentCount}` : ''}
                                  {liveMeta.unreachableCount > 0 ? ` (KLL: ${liveMeta.unreachableCount})` : ''}
                                  {liveMeta.sessionStates.includes('missed') ? ' · Chưa ĐD' : ''}
                                  {liveMeta.sessionStates.includes('upcoming') && liveMeta.attendingCount === 0
                                    ? 'Chưa diễn ra'
                                    : ''}
                                </div>
                              )}
                            </div>
                          ) : (
                            <div className="inline-flex items-center gap-1">
                              <input
                                type="number"
                                min={0}
                                max={5000}
                                value={row.attendingCount}
                                onChange={(e) =>
                                  handleManualClassFieldChange(
                                    row.classId,
                                    'attendingCount',
                                    e.target.value
                                  )
                                }
                                className="w-12 text-center font-mono text-xs border border-slate-300 rounded px-1 py-1 bg-white"
                              />
                              <span>/</span>
                              <input
                                type="number"
                                min={0}
                                max={5000}
                                value={row.totalStudents}
                                onChange={(e) =>
                                  handleManualClassFieldChange(
                                    row.classId,
                                    'totalStudents',
                                    e.target.value
                                  )
                                }
                                className="w-12 text-center font-mono text-xs border border-slate-300 rounded px-1 py-1 bg-white"
                              />
                            </div>
                          )}
                        </td>
                        <td className="px-2.5 py-2 align-middle">
                          <input
                            type="text"
                            value={row.anomalyNote}
                            onChange={(e) =>
                              handleClassAnomalyChange(row.classId, e.target.value)
                            }
                            maxLength={400}
                            placeholder="Không có bất thường (nhập nếu có)..."
                            className="w-full text-xs border border-slate-200 rounded-md px-2.5 py-1.5 bg-slate-50/50 focus:bg-white focus:outline-none focus:border-blue-700"
                          />
                        </td>
                        <td className="px-2 py-2 align-middle text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                handleAddIncident('attendance', row.className)
                              }
                              className="px-2 py-1 text-[11px] font-medium text-blue-900 bg-blue-50 hover:bg-blue-100 rounded border border-blue-200 cursor-pointer"
                              title="Tạo sự vụ mới cho lớp này"
                            >
                              + Sự vụ
                            </button>
                            {!isAppRow && (
                              <button
                                type="button"
                                onClick={() => handleRemoveManualClassRow(row.classId)}
                                className="p-1 text-slate-400 hover:text-red-700 cursor-pointer"
                                title="Xóa dòng lớp bổ sung"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Card List */}
            <div className="md:hidden divide-y divide-slate-200">
              {value.classRows.map((row) => {
                const isAppRow = row.source === 'app';
                return (
                  <div key={row.classId} className="p-3 space-y-2 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      {isAppRow ? (
                        <div>
                          <div className="font-bold text-slate-900">
                            {row.className} · <span className="font-medium text-slate-700">{row.subjectName}</span>
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            GV: {row.teacherName}
                          </div>
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 gap-1.5 flex-1">
                          <input
                            type="text"
                            value={row.className}
                            onChange={(e) =>
                              handleManualClassFieldChange(row.classId, 'className', e.target.value)
                            }
                            placeholder="Tên lớp"
                            className="w-full text-xs border border-slate-300 rounded px-2 py-1"
                          />
                          <div className="grid grid-cols-2 gap-1.5">
                            <input
                              type="text"
                              value={row.subjectName}
                              onChange={(e) =>
                                handleManualClassFieldChange(row.classId, 'subjectName', e.target.value)
                              }
                              placeholder="Môn học"
                              className="w-full text-xs border border-slate-300 rounded px-2 py-1"
                            />
                            <input
                              type="text"
                              value={row.teacherName}
                              onChange={(e) =>
                                handleManualClassFieldChange(row.classId, 'teacherName', e.target.value)
                              }
                              placeholder="Giáo viên"
                              className="w-full text-xs border border-slate-300 rounded px-2 py-1"
                            />
                          </div>
                        </div>
                      )}

                      <div className="shrink-0 text-right">
                        {isAppRow ? (
                          <span className="inline-block font-mono font-bold text-blue-950 bg-blue-50 border border-blue-200 rounded px-2 py-0.5">
                            {row.attendingCount}/{row.totalStudents}
                          </span>
                        ) : (
                          <div className="flex items-center gap-1">
                            <input
                              type="number"
                              min={0}
                              value={row.attendingCount}
                              onChange={(e) =>
                                handleManualClassFieldChange(row.classId, 'attendingCount', e.target.value)
                              }
                              className="w-11 text-center font-mono text-xs border border-slate-300 rounded px-1 py-1"
                            />
                            <span>/</span>
                            <input
                              type="number"
                              min={0}
                              value={row.totalStudents}
                              onChange={(e) =>
                                handleManualClassFieldChange(row.classId, 'totalStudents', e.target.value)
                              }
                              className="w-11 text-center font-mono text-xs border border-slate-300 rounded px-1 py-1"
                            />
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={row.anomalyNote}
                        onChange={(e) =>
                          handleClassAnomalyChange(row.classId, e.target.value)
                        }
                        maxLength={400}
                        placeholder="Điểm bất thường (nếu có)..."
                        className="flex-1 text-xs border border-slate-200 rounded-md px-2.5 py-1.5 bg-slate-50/50 focus:bg-white focus:outline-none focus:border-blue-700"
                      />
                      <button
                        type="button"
                        onClick={() => handleAddIncident('attendance', row.className)}
                        className="px-2.5 py-1.5 text-[11px] font-semibold text-blue-900 bg-blue-50 border border-blue-200 rounded-md shrink-0 cursor-pointer"
                      >
                        + Sự vụ
                      </button>
                      {!isAppRow && (
                        <button
                          type="button"
                          onClick={() => handleRemoveManualClassRow(row.classId)}
                          className="p-1.5 text-slate-400 hover:text-red-700 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* 3. Các sự vụ của từng lớp theo 6 nhóm */}
      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <div className="text-xs font-semibold text-slate-800">
              3. Chi tiết sự vụ của từng lớp ({value.incidents.length} sự vụ)
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Chọn nhanh nhóm sự vụ để thêm mới. Tất cả sự vụ bắt buộc có <strong>Đề xuất phương án xử lý</strong> của quản lý.
            </p>
          </div>
        </div>

        {/* Quick Add Buttons for the 6 Categories */}
        <div className="flex flex-wrap gap-1.5">
          {CLASS_INCIDENT_CATEGORIES.map((cat) => (
            <button
              key={cat.key}
              type="button"
              onClick={() => handleAddIncident(cat.key)}
              disabled={value.incidents.length >= 50}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-950 bg-white hover:bg-blue-50 border border-blue-200 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5 text-blue-800" />
              <span>{cat.label}</span>
            </button>
          ))}
        </div>

        <datalist id="vietbac-class-name-suggestions">
          {classNameSuggestions.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>

        {value.incidents.length === 0 ? (
          <div className="p-4 bg-white border border-dashed border-slate-300 rounded-lg text-center text-xs text-slate-500">
            Chưa có sự vụ phát sinh trong ngày {formatDateVN(reportDate)}. Nếu có trường hợp cần báo cáo về Chuyên cần, Học tập, Ý thức, Phụ huynh, Giữ học sinh hoặc Lớp học & Cơ sở, hãy bấm nút thêm ở trên.
          </div>
        ) : (
          <div className="space-y-3">
            {value.incidents.map((item, idx) => {
              const catMeta =
                CLASS_INCIDENT_CATEGORIES.find((c) => c.key === item.category) ||
                CLASS_INCIDENT_CATEGORIES[0];
              const effStatus = getEffectiveIncidentStatus(item, reportDate);
              const isOverdue = effStatus === 'overdue';

              return (
                <div
                  key={item.id}
                  className={`p-3.5 sm:p-4 bg-white rounded-xl border space-y-3 ${
                    isOverdue
                      ? 'border-red-300 ring-1 ring-red-100'
                      : item.isUrgentEscalation
                      ? 'border-amber-300 ring-1 ring-amber-100'
                      : 'border-slate-200'
                  }`}
                >
                  {/* Card Top Bar */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-bold text-xs text-slate-900">
                        Sự vụ #{idx + 1}
                      </span>
                      <select
                        value={item.category}
                        onChange={(e) =>
                          handleUpdateIncident(item.id, {
                            category: e.target.value as ClassIncidentCategory,
                          })
                        }
                        className="text-xs font-semibold text-blue-950 bg-blue-50 border border-blue-200 rounded-md px-2 py-1 focus:outline-none focus:border-blue-700"
                      >
                        {CLASS_INCIDENT_CATEGORIES.map((c) => (
                          <option key={c.key} value={c.key}>
                            {c.label}
                          </option>
                        ))}
                      </select>

                      <select
                        value={effStatus}
                        onChange={(e) =>
                          handleUpdateIncident(item.id, {
                            status: e.target.value as ClassIncidentStatus,
                          })
                        }
                        className={`text-xs font-semibold rounded-md px-2 py-1 border focus:outline-none ${
                          effStatus === 'overdue'
                            ? 'bg-red-50 text-red-900 border-red-300'
                            : effStatus === 'resolved'
                            ? 'bg-emerald-50 text-emerald-900 border-emerald-300'
                            : effStatus === 'in_progress'
                            ? 'bg-amber-50 text-amber-900 border-amber-300'
                            : 'bg-slate-100 text-slate-800 border-slate-300'
                        }`}
                      >
                        {(Object.keys(CLASS_INCIDENT_STATUS_LABELS) as ClassIncidentStatus[]).map(
                          (st) => (
                            <option key={st} value={st}>
                              {CLASS_INCIDENT_STATUS_LABELS[st]}
                            </option>
                          )
                        )}
                      </select>

                      {item.carriedOverFromDate && (
                        <span className="text-[11px] font-medium text-amber-900 bg-amber-50 border border-amber-200 rounded px-2 py-0.5">
                          Giữ tiếp từ {formatDateVN(item.carriedOverFromDate)}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-red-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(item.isUrgentEscalation)}
                          onChange={(e) =>
                            handleUpdateIncident(item.id, {
                              isUrgentEscalation: e.target.checked,
                            })
                          }
                          className="w-3.5 h-3.5 rounded border-red-300 text-red-700"
                        />
                        <span>Khẩn (2h / Mất an toàn)</span>
                      </label>
                      <button
                        type="button"
                        onClick={() => handleRemoveIncident(item.id)}
                        className="p-1 text-slate-400 hover:text-red-700 rounded cursor-pointer"
                        title="Xóa sự vụ này"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Category Guideline & Quick Presets */}
                  <div className="space-y-1.5">
                    <div className="text-[11px] text-slate-500 leading-relaxed">
                      <strong>Quy chuẩn ({catMeta.label}):</strong> {catMeta.guideline}
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {catMeta.quickPresets.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => {
                            const current = item.issueDescription.trim();
                            const nextDesc = current
                              ? current.includes(preset)
                                ? current
                                : `${preset}: ${current}`
                              : preset;
                            const isUrgentPreset =
                              preset.includes('2 giờ') || preset.includes('an toàn');
                            handleUpdateIncident(item.id, {
                              issueDescription: nextDesc,
                              ...(isUrgentPreset ? { isUrgentEscalation: true } : {}),
                            });
                          }}
                          className="px-2 py-0.5 text-[11px] text-slate-700 bg-slate-100 hover:bg-blue-50 hover:text-blue-900 border border-slate-200 rounded transition-colors cursor-pointer"
                        >
                          + {preset}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Row 1: Lớp, Học sinh, Lần thứ mấy */}
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                    <div className="sm:col-span-4">
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Lớp nào <span className="text-red-600">*</span>
                      </label>
                      <input
                        type="text"
                        list="vietbac-class-name-suggestions"
                        value={item.className}
                        onChange={(e) =>
                          handleUpdateIncident(item.id, { className: e.target.value })
                        }
                        maxLength={120}
                        placeholder="Chọn hoặc nhập tên lớp..."
                        className="w-full text-xs sm:text-sm border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white text-slate-900 focus:outline-none focus:border-blue-800"
                      />
                    </div>
                    <div className="sm:col-span-5">
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Học sinh nào (hoặc GV / CSVC) <span className="text-red-600">*</span>
                      </label>
                      <input
                        type="text"
                        value={item.studentName}
                        onChange={(e) =>
                          handleUpdateIncident(item.id, { studentName: e.target.value })
                        }
                        maxLength={150}
                        placeholder="VD: Nguyễn Văn A (hoặc GV Trần Thị B)"
                        className="w-full text-xs sm:text-sm border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white text-slate-900 focus:outline-none focus:border-blue-800"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Lần thứ mấy <span className="text-red-600">*</span>
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={999}
                        value={item.occurrenceCount}
                        onChange={(e) =>
                          handleUpdateIncident(item.id, {
                            occurrenceCount: Math.max(1, parseInt(e.target.value, 10) || 1),
                          })
                        }
                        className="w-full text-xs sm:text-sm font-mono font-semibold border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white text-slate-900 focus:outline-none focus:border-blue-800"
                      />
                    </div>
                  </div>

                  {/* Row 2: Vấn đề gì */}
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Vấn đề gì <span className="text-red-600">*</span>
                    </label>
                    <textarea
                      rows={2}
                      value={item.issueDescription}
                      onChange={(e) =>
                        handleUpdateIncident(item.id, { issueDescription: e.target.value })
                      }
                      maxLength={500}
                      placeholder="Mô tả cụ thể sự việc, thời điểm phát sinh..."
                      className="w-full text-xs sm:text-sm border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white text-slate-900 focus:outline-none focus:border-blue-800"
                    />
                  </div>

                  {/* Row 3: Đã xử lý ra sao & Phụ huynh phản hồi thế nào */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Đã xử lý ra sao
                      </label>
                      <textarea
                        rows={2}
                        value={item.actionsTaken}
                        onChange={(e) =>
                          handleUpdateIncident(item.id, { actionsTaken: e.target.value })
                        }
                        maxLength={500}
                        placeholder="VD: Giáo viên đã nhắc nhở, QL gọi điện cho phụ huynh lúc 18h15..."
                        className="w-full text-xs sm:text-sm border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white text-slate-900 focus:outline-none focus:border-blue-800"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Phụ huynh phản hồi thế nào
                      </label>
                      <textarea
                        rows={2}
                        value={item.parentFeedback}
                        onChange={(e) =>
                          handleUpdateIncident(item.id, { parentFeedback: e.target.value })
                        }
                        maxLength={500}
                        placeholder="VD: Phụ huynh xác nhận cho con nghỉ ốm / Gọi 2 lần không nghe máy..."
                        className="w-full text-xs sm:text-sm border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white text-slate-900 focus:outline-none focus:border-blue-800"
                      />
                    </div>
                  </div>

                  {/* Row 4: Đề xuất phương án xử lý tiếp theo (MANDATORY) */}
                  <div className="p-2.5 bg-blue-50/50 border border-blue-200/80 rounded-lg">
                    <label className="block text-[11px] font-bold text-blue-950 mb-1">
                      Đề xuất phương án xử lý tiếp theo của quản lý{' '}
                      <span className="text-red-600">* (Bắt buộc — không chỉ nêu vấn đề)</span>
                    </label>
                    <textarea
                      rows={2}
                      value={item.proposedPlan}
                      onChange={(e) =>
                        handleUpdateIncident(item.id, { proposedPlan: e.target.value })
                      }
                      maxLength={500}
                      placeholder="Nêu rõ giải pháp cụ thể quản lý đề xuất thực hiện tiếp theo..."
                      className="w-full text-xs sm:text-sm border border-blue-300 rounded-lg px-2.5 py-1.5 bg-white text-slate-900 focus:outline-none focus:border-blue-800"
                    />
                  </div>

                  {/* Row 5: Ai thực hiện & Hạn đến khi nào */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Ai thực hiện <span className="text-red-600">*</span>
                      </label>
                      <input
                        type="text"
                        value={item.owner}
                        onChange={(e) =>
                          handleUpdateIncident(item.id, { owner: e.target.value })
                        }
                        maxLength={120}
                        placeholder="VD: QL cơ sở / GVCN lớp..."
                        className="w-full text-xs sm:text-sm border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white text-slate-900 focus:outline-none focus:border-blue-800"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Hạn đến khi nào <span className="text-red-600">*</span>
                      </label>
                      <input
                        type="date"
                        value={item.dueDate}
                        onChange={(e) =>
                          handleUpdateIncident(item.id, { dueDate: e.target.value })
                        }
                        className="w-full text-xs sm:text-sm font-mono border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white text-slate-900 focus:outline-none focus:border-blue-800"
                      />
                    </div>
                  </div>

                  {/* Overdue Section: Mandatory Reason & Alternative Plan */}
                  {isOverdue && (
                    <div className="p-3 bg-red-50/80 border border-red-300 rounded-lg space-y-2.5">
                      <div className="text-xs font-bold text-red-900 flex items-center gap-1.5">
                        <AlertTriangle className="w-4 h-4 text-red-700 shrink-0" />
                        <span>
                          Sự vụ đang QUÁ HẠN (Hạn: {formatDateVN(item.dueDate)}) — Bắt buộc nêu lý do và đề xuất phương án khác
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[11px] font-semibold text-red-950 mb-1">
                            Lý do quá hạn <span className="text-red-600">*</span>
                          </label>
                          <textarea
                            rows={2}
                            value={item.overdueReason || ''}
                            onChange={(e) =>
                              handleUpdateIncident(item.id, { overdueReason: e.target.value })
                            }
                            maxLength={400}
                            placeholder="Nêu rõ nguyên nhân chưa hoàn thành đúng hạn..."
                            className="w-full text-xs sm:text-sm border border-red-300 rounded-lg px-2.5 py-1.5 bg-white text-slate-900 focus:outline-none focus:border-red-700"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-red-950 mb-1">
                            Đề xuất phương án khác <span className="text-red-600">*</span>
                          </label>
                          <textarea
                            rows={2}
                            value={item.alternativePlan || ''}
                            onChange={(e) =>
                              handleUpdateIncident(item.id, { alternativePlan: e.target.value })
                            }
                            maxLength={400}
                            placeholder="Đề xuất phương án thay thế và mốc thời gian mới..."
                            className="w-full text-xs sm:text-sm border border-red-300 rounded-lg px-2.5 py-1.5 bg-white text-slate-900 focus:outline-none focus:border-red-700"
                          />
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 4. Tỉ lệ chữ ký phụ huynh toàn trung tâm / cơ sở */}
      <div className="pt-3 border-t border-slate-200 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
              <PenTool className="w-3.5 h-3.5 text-blue-900" />
              <span>4. Tỉ lệ chữ ký phụ huynh cả trung tâm</span>
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Nhập số đã ký / tổng số cần ký để tự tính tỉ lệ %, hoặc nhập trực tiếp tỉ lệ % chữ ký phụ huynh trong ngày.
            </p>
          </div>
          {sigRateValue !== null && (
            <span
              className={`font-mono text-xs font-bold px-2.5 py-1 rounded-md border ${
                sigRateValue >= 90
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : sigRateValue >= 75
                  ? 'bg-amber-50 text-amber-900 border-amber-200'
                  : 'bg-red-50 text-red-900 border-red-200'
              }`}
            >
              Đạt {sigRateValue}%
            </span>
          )}
        </div>

        <div className="p-3 bg-white border border-slate-200 rounded-lg space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-700 mb-1">
                Số đã có chữ ký PH
              </label>
              <input
                type="number"
                inputMode="numeric"
                min={0}
                max={50000}
                value={parentSig?.signedCount ?? ''}
                onChange={(e) => handleParentSignatureChange('signedCount', e.target.value)}
                placeholder="VD: 142"
                className="min-h-[38px] w-full text-sm font-mono font-semibold border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white text-slate-900 focus:outline-none focus:border-blue-800"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-700 mb-1">
                Tổng số cần ký
              </label>
              <input
                type="number"
                inputMode="numeric"
                min={0}
                max={50000}
                value={parentSig?.totalCount ?? ''}
                onChange={(e) => handleParentSignatureChange('totalCount', e.target.value)}
                placeholder="VD: 150"
                className="min-h-[38px] w-full text-sm font-mono font-semibold border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white text-slate-900 focus:outline-none focus:border-blue-800"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-700 mb-1">
                Tỉ lệ chữ ký cả trung tâm (%)
              </label>
              <div className="relative">
                <input
                  type="number"
                  inputMode="decimal"
                  step="0.1"
                  min={0}
                  max={100}
                  value={sigRateValue ?? ''}
                  onChange={(e) => handleParentSignatureChange('ratePercent', e.target.value)}
                  placeholder="VD: 94.7"
                  className="min-h-[38px] w-full text-sm font-mono font-bold border border-blue-300 rounded-lg px-2.5 pr-8 py-1.5 bg-blue-50/40 text-blue-950 focus:outline-none focus:border-blue-800"
                />
                <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-mono font-semibold text-slate-500">
                  %
                </span>
              </div>
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-700 mb-1">
              Ghi chú chữ ký phụ huynh (nếu có)
            </label>
            <input
              type="text"
              value={parentSig?.note ?? ''}
              onChange={(e) => handleParentSignatureChange('note', e.target.value)}
              maxLength={300}
              placeholder="VD: Còn 8 HS chưa có chữ ký ở lớp Toán 8A, GV đã nhắn nhắc phụ huynh..."
              className="w-full text-xs sm:text-sm border border-slate-200 rounded-lg px-2.5 py-1.5 bg-slate-50/50 focus:bg-white text-slate-900 focus:outline-none focus:border-blue-800"
            />
          </div>
        </div>
      </div>

      {/* 5. Cuối báo cáo: Những việc cần Ban Giám đốc quyết định hoặc hỗ trợ */}
      <div className="pt-2 border-t border-slate-200">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 mb-1">
          <label className="block text-xs font-semibold text-slate-800">
            5. Những việc cần Ban Giám đốc quyết định hoặc hỗ trợ (Cuối báo cáo sự vụ)
          </label>
          {onHasUrgentIssueChange && (
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer py-0.5">
              <input
                type="checkbox"
                checked={hasUrgentIssue}
                onChange={(e) => onHasUrgentIssueChange(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 text-blue-800 focus:ring-blue-800"
              />
              <span>Đánh dấu cần Ban lãnh đạo xử lý / chỉ đạo ưu tiên</span>
            </label>
          )}
        </div>
        <p className="text-[11px] text-slate-500 mb-1.5">
          Nêu rõ các khó khăn, đề xuất vượt thẩm quyền cơ sở cần BGĐ phê duyệt, điều phối giáo viên hoặc hỗ trợ xử lý.
        </p>
        <textarea
          rows={2}
          value={value.boardSupportRequests}
          onChange={(e) => updateReport({ boardSupportRequests: e.target.value })}
          maxLength={2000}
          placeholder="Ví dụ: Đề nghị BGĐ phê duyệt hỗ trợ học bù riêng cho em A / Điều phối giáo viên dạy thay lớp Toán 8A..."
          className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white text-slate-900 focus:outline-none focus:border-blue-800"
        />
      </div>

      {value.incidents.some((i) => !i.proposedPlan.trim()) && (
        <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-lg text-[11px] text-amber-900 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-amber-700 shrink-0" />
          <span>
            Lưu ý: Có sự vụ chưa điền <strong>Đề xuất phương án xử lý</strong>. Bạn cần điền đầy đủ trước khi gửi báo cáo.
          </span>
        </div>
      )}
    </div>
  );
};
