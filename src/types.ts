import { Timestamp } from 'firebase/firestore';

export interface DailyReport {
  id: string;
  reportDate: string; // YYYY-MM-DD
  branchCode: string;
  branchName: string;
  attendingCount: number;
  absentCount: number;
  softwareStudentCount?: number;
  softwareDeploymentNotes?: string;
  generalNotes: string;
  teacherWorkNotes: string;
  issuesAndProposals: string;
  hasUrgentIssue: boolean;
  authorUid: string;
  authorName: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface BranchConfig {
  id: string;
  branchCode: string;
  branchName: string;
  managerName: string;
  sortOrder: number;
  isActive: boolean;
  authorUid?: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export const DEFAULT_VIET_BAC_BRANCHES: Omit<BranchConfig, 'id' | 'authorUid' | 'createdAt' | 'updatedAt'>[] = [
  { branchCode: 'lam-thao', branchName: 'Lâm Thao', managerName: 'Ban Quản lý Cơ sở Lâm Thao', sortOrder: 1, isActive: true },
  { branchCode: 'ha-thuong', branchName: 'Hà Thượng', managerName: 'Ban Quản lý Cơ sở Hà Thượng', sortOrder: 2, isActive: true },
  { branchCode: 'quang-vinh', branchName: 'Quang Vinh', managerName: 'Ban Quản lý Cơ sở Quang Vinh', sortOrder: 3, isActive: true },
  { branchCode: 'hung-son', branchName: 'Hùng Sơn', managerName: 'Ban Quản lý Cơ sở Hùng Sơn', sortOrder: 4, isActive: true },
  { branchCode: 'chan-mong', branchName: 'Chân Mộng', managerName: 'Ban Quản lý Cơ sở Chân Mộng', sortOrder: 5, isActive: true },
  { branchCode: 'nong-trang', branchName: 'Nông Trang', managerName: 'Ban Quản lý Cơ sở Nông Trang', sortOrder: 6, isActive: true },
  { branchCode: 'tam-nong', branchName: 'Tam Nông', managerName: 'Ban Quản lý Cơ sở Tam Nông', sortOrder: 7, isActive: true },
  { branchCode: 'thanh-mieu', branchName: 'Thanh Miếu', managerName: 'Ban Quản lý Cơ sở Thanh Miếu', sortOrder: 8, isActive: true },
];

export interface SampleReportSeed {
  branchCode: string;
  branchName: string;
  attendingCount: number;
  absentCount: number;
  softwareStudentCount: number;
  softwareDeploymentNotes: string;
  generalNotes: string;
  teacherWorkNotes: string;
  issuesAndProposals: string;
  hasUrgentIssue: boolean;
}

export const SAMPLE_REPORTS_DATA: SampleReportSeed[] = [
  {
    branchCode: 'lam-thao',
    branchName: 'Lâm Thao',
    attendingCount: 50,
    absentCount: 3,
    softwareStudentCount: 53,
    softwareDeploymentNotes: 'Đã đồng bộ 100% sĩ số và điểm danh trên phần mềm.',
    generalNotes: 'Không phát sinh theo phiếu báo cáo.',
    teacherWorkNotes: 'Không phát sinh về tình hình giáo viên hoặc công việc trong ngày.',
    issuesAndProposals: 'Không có khó khăn hoặc đề xuất mới cần xử lý.',
    hasUrgentIssue: false,
  },
  {
    branchCode: 'ha-thuong',
    branchName: 'Hà Thượng',
    attendingCount: 282,
    absentCount: 4,
    softwareStudentCount: 286,
    softwareDeploymentNotes: 'Đã cập nhật đủ sĩ số và điểm danh trên phần mềm.',
    generalNotes: 'Không phát sinh theo phiếu báo cáo.',
    teacherWorkNotes: 'Không phát sinh về tình hình giáo viên hoặc công việc trong ngày.',
    issuesAndProposals: 'Không có khó khăn hoặc đề xuất mới cần xử lý.',
    hasUrgentIssue: false,
  },
  {
    branchCode: 'quang-vinh',
    branchName: 'Quang Vinh',
    attendingCount: 17,
    absentCount: 1,
    softwareStudentCount: 18,
    softwareDeploymentNotes: 'Đã đồng bộ 100% sĩ số trên phần mềm.',
    generalNotes: 'Không phát sinh theo phiếu báo cáo.',
    teacherWorkNotes: 'Không phát sinh về tình hình giáo viên hoặc công việc trong ngày.',
    issuesAndProposals: 'Không có khó khăn hoặc đề xuất mới cần xử lý.',
    hasUrgentIssue: false,
  },
  {
    branchCode: 'hung-son',
    branchName: 'Hùng Sơn',
    attendingCount: 602,
    absentCount: 138,
    softwareStudentCount: 735,
    softwareDeploymentNotes: 'Đang rà soát cập nhật bổ sung 05 học sinh mới lên phần mềm.',
    generalNotes: 'Không phát sinh theo phiếu báo cáo.',
    teacherWorkNotes: 'Không phát sinh về tình hình giáo viên hoặc công việc trong ngày.',
    issuesAndProposals: 'Tạm thời hôm nay không có khó khăn và tạm thời chưa có đề xuất.',
    hasUrgentIssue: false,
  },
  {
    branchCode: 'chan-mong',
    branchName: 'Chân Mộng',
    attendingCount: 36,
    absentCount: 3,
    softwareStudentCount: 39,
    softwareDeploymentNotes: 'Đã đồng bộ 100% sĩ số trên phần mềm.',
    generalNotes: 'Không phát sinh theo phiếu báo cáo.',
    teacherWorkNotes: 'Không phát sinh về tình hình giáo viên hoặc công việc trong ngày.',
    issuesAndProposals: 'Không có khó khăn hoặc đề xuất mới cần xử lý.',
    hasUrgentIssue: false,
  },
  {
    branchCode: 'nong-trang',
    branchName: 'Nông Trang',
    attendingCount: 131,
    absentCount: 34,
    softwareStudentCount: 165,
    softwareDeploymentNotes: 'Đã cập nhật đủ sĩ số và điểm danh trên phần mềm.',
    generalNotes: 'Không phát sinh theo phiếu báo cáo.',
    teacherWorkNotes: 'Không phát sinh về tình hình giáo viên hoặc công việc trong ngày.',
    issuesAndProposals: 'Không có khó khăn hoặc đề xuất mới cần xử lý.',
    hasUrgentIssue: false,
  },
  {
    branchCode: 'tam-nong',
    branchName: 'Tam Nông',
    attendingCount: 5,
    absentCount: 7,
    softwareStudentCount: 12,
    softwareDeploymentNotes: 'Đã đồng bộ 100% sĩ số trên phần mềm.',
    generalNotes: 'Không phát sinh theo phiếu báo cáo.',
    teacherWorkNotes: 'Không phát sinh về tình hình giáo viên hoặc công việc trong ngày.',
    issuesAndProposals: 'Không có khó khăn hoặc đề xuất mới cần xử lý.',
    hasUrgentIssue: false,
  },
  {
    branchCode: 'thanh-mieu',
    branchName: 'Thanh Miếu',
    attendingCount: 31,
    absentCount: 10,
    softwareStudentCount: 41,
    softwareDeploymentNotes: 'Đã đồng bộ 100% sĩ số trên phần mềm.',
    generalNotes: 'Không phát sinh theo phiếu báo cáo.',
    teacherWorkNotes: 'Không phát sinh về tình hình giáo viên hoặc công việc trong ngày.',
    issuesAndProposals: 'Không có khó khăn hoặc đề xuất mới cần xử lý.',
    hasUrgentIssue: false,
  },
];

export function getActualTotalStudents(report: Pick<DailyReport, 'attendingCount' | 'absentCount'>): number {
  return report.attendingCount + report.absentCount;
}

export function getSoftwareStudentCount(report: Pick<DailyReport, 'attendingCount' | 'absentCount' | 'softwareStudentCount'>): number {
  return typeof report.softwareStudentCount === 'number'
    ? report.softwareStudentCount
    : report.attendingCount + report.absentCount;
}

export function formatNumberVN(num: number): string {
  return num.toLocaleString('vi-VN');
}

export function formatDateVN(isoDate: string): string {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  const [year, month, day] = isoDate.split('-');
  return `${day}/${month}/${year}`;
}

export function getTodayISO(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}
