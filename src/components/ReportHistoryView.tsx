import React from 'react';
import {
  DailyReport,
  formatDateVN,
  formatNumberVN,
  getActualTotalStudents,
  getAvailableSoftwareStudentCount,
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
  hasSoftwareData: boolean;
  matchedSoftwareSum: number;
  matchedActualSum: number;
  hasMatchedPair: boolean;
  totalSupplementary: number;
  hasSupplementaryData: boolean;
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
    const sw = getAvailableSoftwareStudentCount(r);
    const hasSupp = typeof r.attendanceSnapshot?.supplementary === 'number';
    const suppVal = hasSupp ? r.attendanceSnapshot!.supplementary : 0;

    if (!existing) {
      groupedMap.set(r.reportDate, {
        reportDate: r.reportDate,
        reportCount: 1,
        totalAttending: r.attendingCount,
        totalAbsent: r.absentCount,
        totalActual: actual,
        totalSoftware: sw ?? 0,
        hasSoftwareData: sw !== null,
        matchedSoftwareSum: sw ?? 0,
        matchedActualSum: sw !== null ? actual : 0,
        hasMatchedPair: sw !== null,
        totalSupplementary: suppVal,
        hasSupplementaryData: hasSupp,
        urgentCount: r.hasUrgentIssue ? 1 : 0,
        branchesSubmitted: [r.branchName],
      });
    } else {
      existing.reportCount += 1;
      existing.totalAttending += r.attendingCount;
      existing.totalAbsent += r.absentCount;
      existing.totalActual += actual;
      if (sw !== null) {
        existing.hasSoftwareData = true;
        existing.totalSoftware += sw;
        existing.hasMatchedPair = true;
        existing.matchedSoftwareSum += sw;
        existing.matchedActualSum += actual;
      }
      if (hasSupp) {
        existing.hasSupplementaryData = true;
        existing.totalSupplementary += suppVal;
      }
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
    <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 mb-4 sm:mb-5 border-b border-slate-200">
        <div>
          <h2 className="text-base font-bold text-slate-900">
            Lịch sử báo cáo tổng hợp theo ngày
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Tra cứu nhanh số liệu tổng hợp học sinh đi học, học tăng cường, xin nghỉ và đối soát trên phần mềm (Không cần đăng nhập)
          </p>
        </div>
        <div className="text-xs text-slate-500 font-mono">
          Tổng số ngày có dữ liệu: {summaries.length} ngày
        </div>
      </div>

      {summaries.length === 0 ? (
        <div className="text-center py-10 sm:py-12">
          <FileText className="w-8 h-8 text-slate-300 mx-auto mb-2" />
          <p className="text-sm text-slate-600 font-medium">Chưa có lịch sử báo cáo trên hệ thống</p>
          <p className="text-xs text-slate-500 mt-1">
            Khi các quản lý cơ sở gửi báo cáo cuối ngày, dữ liệu sẽ tự động lưu trữ theo từng ngày tại đây.
          </p>
        </div>
      ) : (
        <>
          {/* Mobile Tap Card List (No horizontal scroll on phone, hidden on md+) */}
          <div className="md:hidden space-y-3">
            {summaries.map((day) => {
              const isCurrent = day.reportDate === selectedDate;
              const diff = day.hasMatchedPair
                ? day.matchedSoftwareSum - day.matchedActualSum
                : null;

              return (
                <div
                  key={day.reportDate}
                  onClick={() => onSelectDateAndViewReport(day.reportDate)}
                  className={`border rounded-xl p-3.5 transition-colors cursor-pointer ${
                    isCurrent
                      ? 'border-blue-800 bg-blue-50/40'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between pb-2.5 mb-2.5 border-b border-slate-100">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-sm text-slate-950">
                        Ngày {formatDateVN(day.reportDate)}
                      </span>
                      <span className="text-xs text-slate-500 font-mono">
                        · {String(day.reportCount).padStart(2, '0')} phiếu
                      </span>
                    </div>
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-blue-900">
                      <span>Xem báo cáo</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-center bg-slate-50 rounded-lg p-2 border border-slate-200/70">
                    <div>
                      <div className="text-[11px] text-slate-500">Đi học</div>
                      <div className="font-mono font-bold text-xs text-emerald-800 mt-0.5">
                        {formatNumberVN(day.totalAttending)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">Xin nghỉ</div>
                      <div className="font-mono font-bold text-xs text-amber-800 mt-0.5">
                        {formatNumberVN(day.totalAbsent)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">Tăng cường (TC)</div>
                      <div className="font-mono font-bold text-xs text-blue-950 mt-0.5">
                        {day.hasSupplementaryData ? formatNumberVN(day.totalSupplementary) : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">PM / Thực tế</div>
                      <div className="font-mono font-bold text-xs text-slate-900 mt-0.5">
                        {day.hasSoftwareData ? formatNumberVN(day.totalSoftware) : '—'}/
                        {formatNumberVN(day.totalActual)}{' '}
                        {diff !== null && (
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
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="text-xs text-slate-500 mt-2 truncate">
                    Đã gửi: {day.branchesSubmitted.join(', ')}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop Table (Shown on md+) */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                  <th className="py-3 px-3">Ngày báo cáo</th>
                  <th className="py-3 px-3 text-right">Số phiếu</th>
                  <th className="py-3 px-3 text-right">Đi học TT</th>
                  <th className="py-3 px-3 text-right">Nghỉ TT</th>
                  <th className="py-3 px-3 text-right">Tăng cường (TC)</th>
                  <th className="py-3 px-3 text-right">Tổng HS TT</th>
                  <th className="py-3 px-3 text-right">Tổng ghi nhận PM</th>
                  <th className="py-3 px-3 text-right">Chênh lệch</th>
                  <th className="py-3 px-3">Các cơ sở đã gửi</th>
                  <th className="py-3 px-3 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {summaries.map((day) => {
                  const isCurrent = day.reportDate === selectedDate;
                  const diff = day.hasMatchedPair
                    ? day.matchedSoftwareSum - day.matchedActualSum
                    : null;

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
                      <td className="py-3 px-3 text-right font-mono font-semibold text-blue-950">
                        {day.hasSupplementaryData ? formatNumberVN(day.totalSupplementary) : '—'}
                      </td>
                      <td className="py-3 px-3 text-right font-mono font-semibold text-slate-900">
                        {formatNumberVN(day.totalActual)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono font-semibold text-slate-900">
                        {day.hasSoftwareData ? formatNumberVN(day.totalSoftware) : '—'}
                      </td>
                      <td className="py-3 px-3 text-right font-mono">
                        {diff === null ? (
                          <span className="text-slate-400">—</span>
                        ) : diff === 0 ? (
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
        </>
      )}
    </div>
  );
};
