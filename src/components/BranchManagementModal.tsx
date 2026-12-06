import React, { useState, useEffect } from 'react';
import { User } from 'firebase/auth';
import { doc, setDoc, serverTimestamp } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  BranchConfig,
  DEFAULT_VIET_BAC_BRANCHES,
  RemoteBranchItem,
  findDuplicateBranchLinks,
  isAdminEmail,
  mergeDefaultBranchesPreservingLinks,
  suggestRemoteBranchMatch,
} from '../types';
import { fetchAdminRemoteBranches } from '../services/attendanceApi';
import {
  Plus,
  RotateCcw,
  Check,
  Link2,
  Sparkles,
  AlertTriangle,
  RefreshCw,
  Save,
} from 'lucide-react';

interface BranchManagementModalProps {
  user: User | null;
  isAdminSession: boolean;
  branches: BranchConfig[];
  onOpenAdminLogin?: () => void;
}

export const BranchDirectoryView: React.FC<BranchManagementModalProps> = ({
  user,
  isAdminSession,
  branches,
  onOpenAdminLogin,
}) => {
  const isAdmin = isAdminSession || isAdminEmail(user?.email);
  const effectiveAuthorUid = user?.uid || 'vietbac-admin';

  const [newBranchName, setNewBranchName] = useState('');
  const [newManagerName, setNewManagerName] = useState('');
  const [newAttendanceBranchId, setNewAttendanceBranchId] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Remote branches from app.giaoducvietbac.edu.vn
  const [remoteBranches, setRemoteBranches] = useState<RemoteBranchItem[]>([]);
  const [loadingRemote, setLoadingRemote] = useState(false);
  const [remoteError, setRemoteError] = useState<string | null>(null);

  // Draft mapping state: branchCode -> attendanceBranchId
  const [draftLinks, setDraftLinks] = useState<Record<string, string>>({});
  const [confirmingSaveLinks, setConfirmingSaveLinks] = useState(false);

  const sortedBranches = [...branches].sort((a, b) => a.sortOrder - b.sortOrder);

  // Sync draftLinks whenever branches update from Firestore
  useEffect(() => {
    const initial: Record<string, string> = {};
    for (const b of branches) {
      initial[b.branchCode] = b.attendanceBranchId || '';
    }
    setDraftLinks(initial);
  }, [branches]);

  const loadRemoteBranches = async (force = false) => {
    if (!isAdmin) return;
    setLoadingRemote(true);
    setRemoteError(null);
    try {
      const res = await fetchAdminRemoteBranches(force);
      if (res.ok) {
        setRemoteBranches(res.items || []);
      } else {
        setRemoteError(
          res.error || 'Chưa thể tải danh sách cơ sở từ API. Vui lòng kiểm tra Cài đặt tích hợp.'
        );
      }
    } catch (err) {
      setRemoteError(
        err instanceof Error ? err.message : 'Lỗi kết nối khi lấy danh sách cơ sở từ API.'
      );
    } finally {
      setLoadingRemote(false);
    }
  };

  useEffect(() => {
    if (isAdmin) {
      loadRemoteBranches(false);
    }
  }, [isAdmin]);

  // Auto-suggest remote branch when typing newBranchName
  useEffect(() => {
    if (!newBranchName.trim() || remoteBranches.length === 0) return;
    const match = suggestRemoteBranchMatch(newBranchName, remoteBranches);
    if (match) {
      setNewAttendanceBranchId(match.id);
    }
  }, [newBranchName, remoteBranches]);

  const slugifyCode = (name: string): string => {
    return name
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 36);
  };

  // Detect duplicate links in draftLinks
  const duplicateMap = findDuplicateBranchLinks(
    sortedBranches.map((b) => ({
      branchCode: b.branchCode,
      branchName: b.branchName,
      attendanceBranchId: draftLinks[b.branchCode] || '',
    }))
  );
  const duplicateEntries = Object.entries(duplicateMap);

  // Check if draftLinks have unsaved changes
  const changedBranches = sortedBranches.filter(
    (b) => (draftLinks[b.branchCode] || '') !== (b.attendanceBranchId || '')
  );

  const handleAutoSuggestLinks = () => {
    setStatusMessage(null);
    if (remoteBranches.length === 0) {
      setStatusMessage({
        type: 'error',
        text: 'Chưa có danh sách cơ sở từ API để gợi ý ghép nối. Hãy nhấn "Tải danh sách cơ sở API".',
      });
      return;
    }

    const nextDraft = { ...draftLinks };
    let matchedCount = 0;
    for (const b of sortedBranches) {
      const suggested = suggestRemoteBranchMatch(b.branchName, remoteBranches);
      if (suggested) {
        nextDraft[b.branchCode] = suggested.id;
        matchedCount += 1;
      }
    }
    setDraftLinks(nextDraft);
    setConfirmingSaveLinks(true);
    setStatusMessage({
      type: 'success',
      text: `Đã tự động gợi ý ghép nối cho ${matchedCount}/${sortedBranches.length} cơ sở theo tên. Vui lòng kiểm tra và nhấn "Xác nhận lưu liên kết".`,
    });
  };

  const handleConfirmSaveLinks = async () => {
    if (!isAdmin) return;
    setIsSaving(true);
    setStatusMessage(null);
    try {
      for (const b of sortedBranches) {
        const selectedId = (draftLinks[b.branchCode] || '').trim();
        const remoteObj = remoteBranches.find((r) => r.id === selectedId);
        const remoteName = remoteObj
          ? remoteObj.name
          : selectedId
          ? b.attendanceBranchName || `ID #${selectedId}`
          : '';

        const payload: Record<string, any> = {
          branchCode: b.branchCode,
          branchName: b.branchName,
          managerName: b.managerName,
          ...(b.managerEmail ? { managerEmail: b.managerEmail } : {}),
          attendanceBranchId: selectedId,
          attendanceBranchName: remoteName,
          sortOrder: b.sortOrder,
          isActive: b.isActive,
          authorUid: effectiveAuthorUid,
          createdAt: b.createdAt ? b.createdAt : serverTimestamp(),
          updatedAt: serverTimestamp(),
        };

        await setDoc(doc(db, 'branches', b.branchCode), payload);
      }

      setConfirmingSaveLinks(false);
      setStatusMessage({
        type: 'success',
        text: 'Đã lưu cấu hình liên kết ID cơ sở (attendanceBranchId) thành công.',
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'branches');
    } finally {
      setIsSaving(false);
    }
  };

  const handleAddBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    setStatusMessage(null);
    const trimmedName = newBranchName.trim().slice(0, 100);
    if (!trimmedName) return;

    const code = slugifyCode(trimmedName);
    if (code.length < 2) {
      setStatusMessage({
        type: 'error',
        text: 'Tên cơ sở phải có ít nhất 2 ký tự chữ hoặc số.',
      });
      return;
    }

    const trimmedManager = (
      newManagerName.trim() || `Ban Quản lý Cơ sở ${trimmedName}`
    ).slice(0, 120);
    const nextOrder = sortedBranches.length + 1;
    const selectedId = newAttendanceBranchId.trim();
    const remoteObj = remoteBranches.find((r) => r.id === selectedId);

    setIsSaving(true);
    try {
      await setDoc(doc(db, 'branches', code), {
        branchCode: code,
        branchName: trimmedName,
        managerName: trimmedManager,
        ...(selectedId
          ? {
              attendanceBranchId: selectedId,
              attendanceBranchName: remoteObj ? remoteObj.name : `ID #${selectedId}`,
            }
          : {}),
        sortOrder: nextOrder,
        isActive: true,
        authorUid: effectiveAuthorUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setNewBranchName('');
      setNewManagerName('');
      setNewAttendanceBranchId('');
      setStatusMessage({
        type: 'success',
        text: `Đã thêm cơ sở ${trimmedName}${
          selectedId ? ` (đã liên kết ID #${selectedId})` : ''
        } vào danh mục hệ thống.`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `branches/${code}`);
    } finally {
      setIsSaving(false);
    }
  };

  /**
   * Syncs the 08 default branches while strictly preserving existing attendanceBranchId links (Section 3).
   */
  const handleSyncDefaultBranches = async () => {
    if (!isAdmin) return;
    setIsSaving(true);
    setStatusMessage(null);
    try {
      const mergedDefaults = mergeDefaultBranchesPreservingLinks(
        DEFAULT_VIET_BAC_BRANCHES,
        branches
      );

      for (const b of mergedDefaults) {
        const existingDoc = branches.find((item) => item.branchCode === b.branchCode);
        await setDoc(doc(db, 'branches', b.branchCode), {
          branchCode: b.branchCode,
          branchName: b.branchName,
          managerName: b.managerName,
          ...(b.managerEmail ? { managerEmail: b.managerEmail } : {}),
          ...(b.attendanceBranchId ? { attendanceBranchId: b.attendanceBranchId } : {}),
          ...(b.attendanceBranchName ? { attendanceBranchName: b.attendanceBranchName } : {}),
          sortOrder: b.sortOrder,
          isActive: true,
          authorUid: effectiveAuthorUid,
          createdAt: existingDoc?.createdAt ? existingDoc.createdAt : serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      setStatusMessage({
        type: 'success',
        text: 'Đã đồng bộ 08 cơ sở chuẩn của Hệ thống Việt Bắc (giữ nguyên toàn bộ liên kết ID điểm danh hiện có).',
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'branches');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-8 items-start">
      <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Danh sách cơ sở & Liên kết phần mềm Điểm danh
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Hệ thống sử dụng ID đã liên kết (attendanceBranchId) làm định danh duy nhất khi lấy dữ liệu tự động
            </p>
          </div>

          {isAdmin ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => loadRemoteBranches(true)}
                disabled={loadingRemote || isSaving}
                className="min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingRemote ? 'animate-spin' : ''}`} />
                <span>Tải cơ sở từ API ({remoteBranches.length})</span>
              </button>

              <button
                type="button"
                onClick={handleAutoSuggestLinks}
                disabled={loadingRemote || isSaving}
                className="min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-900 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Tự động gợi ý ghép nối</span>
              </button>

              <button
                type="button"
                onClick={handleSyncDefaultBranches}
                disabled={isSaving}
                className="min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Đồng bộ 08 cơ sở mặc định</span>
              </button>
            </div>
          ) : (
            onOpenAdminLogin && (
              <button
                type="button"
                onClick={onOpenAdminLogin}
                className="min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-blue-950 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <span>Đăng nhập Quản trị để cấu hình liên kết →</span>
              </button>
            )
          )}
        </div>

        {isAdmin && remoteError && (
          <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <strong>Thông báo kết nối API:</strong> {remoteError} Bạn vẫn có thể xem hoặc nhập mã ID cơ sở trực tiếp.
            </div>
          </div>
        )}

        {/* Duplicate Link Warning Banner */}
        {duplicateEntries.length > 0 && (
          <div className="p-3.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-900 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="font-bold">
                Cảnh báo phát hiện liên kết trùng ID cơ sở điểm danh:
              </div>
              {duplicateEntries.map(([dupId, branchNames]) => {
                const remoteName =
                  remoteBranches.find((r) => r.id === dupId)?.name || `ID #${dupId}`;
                return (
                  <div key={dupId}>
                    • Cơ sở API <strong>{remoteName} (ID: {dupId})</strong> đang được chọn trùng cho:{' '}
                    <strong>{branchNames.join(', ')}</strong>.
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Mobile Card Grid */}
        <div className="sm:hidden grid grid-cols-1 gap-2.5">
          {sortedBranches.map((branch) => {
            const linkedId = draftLinks[branch.branchCode] || '';
            return (
              <div
                key={branch.branchCode}
                className="border border-slate-200 rounded-lg p-3 bg-slate-50/60 space-y-2.5"
              >
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-sm font-bold text-slate-900">
                      {String(branch.sortOrder).padStart(2, '0')}. Cơ sở {branch.branchName}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">{branch.managerName}</div>
                  </div>
                  <span className="font-mono text-xs text-slate-500">{branch.branchCode}</span>
                </div>

                {isAdmin ? (
                  <div className="pt-2 border-t border-slate-200/80">
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Cơ sở tương ứng trên phần mềm điểm danh:
                    </label>
                    {remoteBranches.length > 0 ? (
                      <select
                        value={linkedId}
                        onChange={(e) => {
                          setDraftLinks((prev) => ({
                            ...prev,
                            [branch.branchCode]: e.target.value,
                          }));
                          setConfirmingSaveLinks(true);
                        }}
                        className="min-h-[40px] w-full text-xs border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white text-slate-900"
                      >
                        <option value="">-- Chưa liên kết --</option>
                        {remoteBranches.map((rb) => (
                          <option key={rb.id} value={rb.id}>
                            {rb.name} (ID: {rb.id})
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        value={linkedId}
                        onChange={(e) => {
                          setDraftLinks((prev) => ({
                            ...prev,
                            [branch.branchCode]: e.target.value,
                          }));
                          setConfirmingSaveLinks(true);
                        }}
                        placeholder="Nhập ID cơ sở (attendanceBranchId)..."
                        className="min-h-[40px] w-full text-xs font-mono border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white text-slate-900"
                      />
                    )}
                  </div>
                ) : (
                  <div className="pt-2 border-t border-slate-200/80 flex items-center justify-between text-xs">
                    <span className="text-slate-500">Liên kết phần mềm:</span>
                    {branch.attendanceBranchId ? (
                      <span className="font-mono font-medium text-emerald-800">
                        {branch.attendanceBranchName || 'Đã liên kết'} (ID: {branch.attendanceBranchId})
                      </span>
                    ) : (
                      <span className="text-amber-700">Chưa liên kết</span>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Desktop Table */}
        <div className="hidden sm:block overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                <th className="py-2.5 px-2.5 w-14">Thứ tự</th>
                <th className="py-2.5 px-2.5">Tên cơ sở (Báo cáo)</th>
                <th className="py-2.5 px-2.5">Mã định danh</th>
                <th className="py-2.5 px-2.5">Liên kết cơ sở trên Phần mềm Điểm danh</th>
                <th className="py-2.5 px-2.5 text-right">ID Liên kết</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {sortedBranches.map((branch) => {
                const linkedId = draftLinks[branch.branchCode] || '';
                const isDup = Boolean(linkedId && duplicateMap[linkedId]);

                return (
                  <tr
                    key={branch.branchCode}
                    className={`hover:bg-slate-50 ${isDup ? 'bg-red-50/40' : ''}`}
                  >
                    <td className="py-2.5 px-2.5 font-mono text-xs text-slate-500">
                      {String(branch.sortOrder).padStart(2, '0')}
                    </td>
                    <td className="py-2.5 px-2.5">
                      <div className="font-medium text-slate-900">{branch.branchName}</div>
                      <div className="text-[11px] text-slate-500">{branch.managerName}</div>
                    </td>
                    <td className="py-2.5 px-2.5 font-mono text-xs text-slate-500">
                      {branch.branchCode}
                    </td>
                    <td className="py-2.5 px-2.5">
                      {isAdmin ? (
                        remoteBranches.length > 0 ? (
                          <select
                            value={linkedId}
                            onChange={(e) => {
                              setDraftLinks((prev) => ({
                                ...prev,
                                [branch.branchCode]: e.target.value,
                              }));
                              setConfirmingSaveLinks(true);
                            }}
                            className={`min-h-[38px] w-full text-xs border rounded-lg px-2.5 py-1.5 bg-white text-slate-900 focus:outline-none focus:border-blue-800 ${
                              isDup ? 'border-red-400 bg-red-50' : 'border-slate-300'
                            }`}
                          >
                            <option value="">-- Chưa liên kết cơ sở --</option>
                            {remoteBranches.map((rb) => (
                              <option key={rb.id} value={rb.id}>
                                {rb.name} (ID: {rb.id})
                              </option>
                            ))}
                            {linkedId &&
                              !remoteBranches.some((rb) => rb.id === linkedId) && (
                                <option value={linkedId}>
                                  {branch.attendanceBranchName || `Đã liên kết ID #${linkedId}`} (ID: {linkedId})
                                </option>
                              )}
                          </select>
                        ) : (
                          <input
                            type="text"
                            value={linkedId}
                            onChange={(e) => {
                              setDraftLinks((prev) => ({
                                ...prev,
                                [branch.branchCode]: e.target.value,
                              }));
                              setConfirmingSaveLinks(true);
                            }}
                            placeholder="Nhập attendanceBranchId..."
                            className="min-h-[38px] w-full text-xs font-mono border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white text-slate-900"
                          />
                        )
                      ) : branch.attendanceBranchId ? (
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-800">
                          <Link2 className="w-3.5 h-3.5" />
                          <span>{branch.attendanceBranchName || 'Đã liên kết phần mềm'}</span>
                        </span>
                      ) : (
                        <span className="text-xs text-amber-700">Chưa liên kết</span>
                      )}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono text-xs">
                      {linkedId ? (
                        <span className="font-semibold text-blue-950 bg-blue-50 border border-blue-200 rounded px-2 py-0.5">
                          #{linkedId}
                        </span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Admin Confirmation Bar before saving branch links */}
        {isAdmin && (confirmingSaveLinks || changedBranches.length > 0) && (
          <div className="p-3.5 bg-blue-50/90 border border-blue-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs text-blue-950 space-y-0.5">
              <div className="font-bold">
                Xác nhận cập nhật liên kết cơ sở ({changedBranches.length} thay đổi chưa lưu)
              </div>
              <div className="text-blue-900">
                Vui lòng kiểm tra kỹ cặp ghép nối cơ sở báo cáo ↔ ID phần mềm điểm danh trước khi xác nhận lưu.
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  const reset: Record<string, string> = {};
                  for (const b of branches) {
                    reset[b.branchCode] = b.attendanceBranchId || '';
                  }
                  setDraftLinks(reset);
                  setConfirmingSaveLinks(false);
                }}
                disabled={isSaving}
                className="min-h-[40px] px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
              >
                Hủy thay đổi
              </button>
              <button
                type="button"
                onClick={handleConfirmSaveLinks}
                disabled={isSaving}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-blue-900 hover:bg-blue-800 rounded-lg cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{isSaving ? 'Đang lưu...' : 'Xác nhận lưu liên kết'}</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Right Column: Add New Branch with Direct Linking */}
      <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-4 sm:p-6">
        <h3 className="text-base font-bold text-slate-900 mb-1">Thêm cơ sở mới & Thiết lập liên kết</h3>
        <p className="text-xs text-slate-500 mb-5">
          {isAdmin
            ? 'Khi mở thêm cơ sở mới, Admin có thể thiết lập trực tiếp liên kết với cơ sở tương ứng trên phần mềm điểm danh.'
            : 'Chỉ Quản trị viên hệ thống (Admin) mới có quyền thêm hoặc thay đổi cấu hình liên kết cơ sở.'}
        </p>

        <form onSubmit={handleAddBranch} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Tên cơ sở mới <span className="text-red-600">*</span>
            </label>
            <input
              type="text"
              value={newBranchName}
              onChange={(e) => setNewBranchName(e.target.value)}
              placeholder="Ví dụ: Việt Trì"
              maxLength={100}
              required
              disabled={!isAdmin}
              className="min-h-[44px] w-full text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white text-slate-900 disabled:bg-slate-100 focus:outline-none focus:border-blue-800"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Họ tên Quản lý phụ trách
            </label>
            <input
              type="text"
              value={newManagerName}
              onChange={(e) => setNewManagerName(e.target.value)}
              placeholder="Ví dụ: Nguyễn Văn A"
              maxLength={120}
              disabled={!isAdmin}
              className="min-h-[44px] w-full text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white text-slate-900 disabled:bg-slate-100 focus:outline-none focus:border-blue-800"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Liên kết cơ sở trên phần mềm điểm danh (attendanceBranchId)
            </label>
            {remoteBranches.length > 0 ? (
              <select
                value={newAttendanceBranchId}
                onChange={(e) => setNewAttendanceBranchId(e.target.value)}
                disabled={!isAdmin}
                className="min-h-[44px] w-full text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white text-slate-900 disabled:bg-slate-100 focus:outline-none focus:border-blue-800"
              >
                <option value="">-- Chọn cơ sở liên kết (Tùy chọn) --</option>
                {remoteBranches.map((rb) => (
                  <option key={rb.id} value={rb.id}>
                    {rb.name} (ID: {rb.id})
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                value={newAttendanceBranchId}
                onChange={(e) => setNewAttendanceBranchId(e.target.value)}
                placeholder="Nhập ID cơ sở trên phần mềm (nếu có)"
                disabled={!isAdmin}
                className="min-h-[44px] w-full text-sm font-mono border border-slate-300 rounded-lg px-3 py-2 bg-white text-slate-900 disabled:bg-slate-100 focus:outline-none focus:border-blue-800"
              />
            )}
          </div>

          {statusMessage && (
            <div
              className={`p-3 rounded-lg border text-xs flex items-start gap-2 ${
                statusMessage.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-red-50 border-red-200 text-red-900'
              }`}
            >
              {statusMessage.type === 'success' ? (
                <Check className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
              )}
              <span>{statusMessage.text}</span>
            </div>
          )}

          {isAdmin && (
            <button
              type="submit"
              disabled={isSaving}
              className="min-h-[46px] w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>{isSaving ? 'Đang lưu...' : 'Thêm cơ sở vào hệ thống'}</span>
            </button>
          )}
        </form>
      </div>
    </div>
  );
};
