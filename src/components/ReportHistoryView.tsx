import React from 'react';
import {
  DailyReport,
  formatDateVN,
  formatNumberVN,
  getActualTotalStudents,
  getSoftwareStudentCount,
} from '../types';
import { ArrowRight, FileText } from 'lucide-react';

interface ReportHistoryViewProps {
  recentReports: DailyReport[];
  selectedDate: string;
  onSelectDateAndViewReport: (date: string) => void;
}

interface DaySummary {
  reportDate: string;
  reportCount: number;
  totalAttending: number;
  totalAbsent: number;
  totalActual: number;
  totalSoftware: number;
  urgentCount: number;
  branchesSubmitted: string[];
}

export const ReportHistoryView: React.FC<ReportHistoryViewProps> = ({
  recentReports,
  selectedDate,
  onSelectDateAndViewReport,
}) => {
  // Group reports by reportDate
  const groupedMap = new Map<string, DaySummary>();

  recentReports.forEach((r) => {
    const existing = groupedMap.get(r.reportDate);
    const actual = getActualTotalStudents(r);
    const sw = getSoftwareStudentCount(r);

    if (!existing) {
      groupedMap.set(r.reportDate, {
        reportDate: r.reportDate,
        reportCount: 1,
        totalAttending: r.attendingCount,
        totalAbsent: r.absentCount,
        totalActual: actual,
        totalSoftware: sw,
        urgentCount: r.hasUrgentIssue ? 1 : 0,
        branchesSubmitted: [r.branchName],
      });
    } else {
      existing.reportCount += 1;
      existing.totalAttending += r.attendingCount;
      existing.totalAbsent += r.absentCount;
      existing.totalActual += actual;
      existing.totalSoftware += sw;
      if (r.hasUrgentIssue) existing.urgentCount += 1;
      if (!existing.branchesSubmitted.includes(r.branchName)) {
        existing.branchesSubmitted.push(r.branchName);
      }
    }
  });

  const summaries = Array.from(groupedMap.values()).sort((a, b) =>
    b.reportDate.localeCompare(a.reportDate)
  );

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 mb-5 border-b border-slate-200">
        <div>
          <h2 className="text-base font-bold text-slate-900">
            Lịch sử báo cáo tổng hợp theo ngày
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Tra cứu nhanh số liệu tổng hợp học sinh đi học, xin nghỉ và đối soát số lượng học sinh trên phần mềm
          </p>
        </div>
        <div className="text-xs text-slate-500 font-mono">
          Tổng số ngày có dữ liệu: {summaries.length} ngày
        </div>
      </div>

      {summaries.length === 0 ? (
        <div className="text-center py-12">
          <FileText className="w-8 h-8 text-slate-300 mx-auto mb-2" />
          <p className="text-sm text-slate-600 font-medium">Chưa có lịch sử báo cáo trên hệ thống</p>
          <p className="text-xs text-slate-500 mt-1">
            Khi các quản lý cơ sở gửi báo cáo cuối ngày, dữ liệu sẽ tự động lưu trữ theo từng ngày tại đây.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                <th className="py-3 px-3">Ngày báo cáo</th>
                <th className="py-3 px-3 text-right">Số phiếu</th>
                <th className="py-3 px-3 text-right">HS đi học</th>
                <th className="py-3 px-3 text-right">HS xin nghỉ</th>
                <th className="py-3 px-3 text-right">Tổng HS thực tế</th>
                <th className="py-3 px-3 text-right">HS trên phần mềm</th>
                <th className="py-3 px-3 text-right">Chênh lệch</th>
                <th className="py-3 px-3">Các cơ sở đã gửi</th>
                <th className="py-3 px-3 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {summaries.map((day) => {
                const isCurrent = day.reportDate === selectedDate;
                const diff = day.totalSoftware - day.totalActual;

                return (
                  <tr
                    key={day.reportDate}
                    className={`hover:bg-slate-50 transition-colors ${
                      isCurrent ? 'bg-blue-50/40' : ''
                    }`}
                  >
                    <td className="py-3 px-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                      {formatDateVN(day.reportDate)}
                      {isCurrent && (
                        <span className="ml-2 font-sans text-xs font-normal text-blue-700">
                          · Đang xem
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-slate-800">
                      {String(day.reportCount).padStart(2, '0')}
                    </td>
                    <td className="py-3 px-3 text-right font-mono font-semibold text-emerald-800">
                      {formatNumberVN(day.totalAttending)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-amber-800">
                      {formatNumberVN(day.totalAbsent)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono font-semibold text-slate-900">
                      {formatNumberVN(day.totalActual)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono font-semibold text-slate-900">
                      {formatNumberVN(day.totalSoftware)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono">
                      {diff === 0 ? (
                        <span className="text-emerald-700">0 (Khớp)</span>
                      ) : diff > 0 ? (
                        <span className="text-blue-800 font-semibold">+{formatNumberVN(diff)}</span>
                      ) : (
                        <span className="text-amber-800 font-semibold">{formatNumberVN(diff)}</span>
                      )}
                    </td>
                    <td className="py-3 px-3 text-xs text-slate-600 max-w-xs truncate">
                      {day.branchesSubmitted.join(', ')}
                    </td>
                    <td className="py-3 px-3 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onSelectDateAndViewReport(day.reportDate)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-blue-900 hover:underline cursor-pointer"
                      >
                        <span>Xem báo cáo</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
