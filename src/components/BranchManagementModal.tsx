import React, { useState } from 'react';
import { User } from 'firebase/auth';
import { doc, setDoc, serverTimestamp } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { BranchConfig, DEFAULT_VIET_BAC_BRANCHES } from '../types';
import { Plus, RotateCcw, Check } from 'lucide-react';

interface BranchManagementModalProps {
  user: User;
  branches: BranchConfig[];
}

export const BranchDirectoryView: React.FC<BranchManagementModalProps> = ({
  user,
  branches,
}) => {
  const [newBranchName, setNewBranchName] = useState('');
  const [newManagerName, setNewManagerName] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const sortedBranches = [...branches].sort((a, b) => a.sortOrder - b.sortOrder);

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

  const handleAddBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMessage(null);
    const trimmedName = newBranchName.trim().slice(0, 100);
    if (!trimmedName) return;

    const code = slugifyCode(trimmedName);
    if (code.length < 2) {
      setStatusMessage('Tên cơ sở phải có ít nhất 2 ký tự chữ hoặc số.');
      return;
    }

    const trimmedManager = (newManagerName.trim() || `Ban Quản lý Cơ sở ${trimmedName}`).slice(
      0,
      120
    );
    const nextOrder = sortedBranches.length + 1;

    setIsSaving(true);
    try {
      await setDoc(doc(db, 'branches', code), {
        branchCode: code,
        branchName: trimmedName,
        managerName: trimmedManager,
        sortOrder: nextOrder,
        isActive: true,
        authorUid: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setNewBranchName('');
      setNewManagerName('');
      setStatusMessage(`Đã thêm cơ sở ${trimmedName} vào danh mục hệ thống.`);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `branches/${code}`);
    } finally {
      setIsSaving(false);
    }
  };

  const handleSyncDefaultBranches = async () => {
    setIsSaving(true);
    setStatusMessage(null);
    try {
      for (const b of DEFAULT_VIET_BAC_BRANCHES) {
        await setDoc(doc(db, 'branches', b.branchCode), {
          branchCode: b.branchCode,
          branchName: b.branchName,
          managerName: b.managerName,
          sortOrder: b.sortOrder,
          isActive: true,
          authorUid: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      setStatusMessage('Đã đồng bộ đầy đủ 08 cơ sở chuẩn của Hệ thống Việt Bắc.');
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'branches');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-8 items-start">
      <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-4 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 mb-4 border-b border-slate-200">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Danh sách cơ sở thuộc Hệ thống Việt Bắc
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Các cơ sở được sắp xếp theo thứ tự hiển thị trong Báo cáo Tổng hợp trình BGĐ
            </p>
          </div>
          <button
            type="button"
            onClick={handleSyncDefaultBranches}
            disabled={isSaving}
            className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Đồng bộ 08 cơ sở mặc định</span>
          </button>
        </div>

        {/* Mobile Card Grid */}
        <div className="sm:hidden grid grid-cols-1 gap-2.5">
          {sortedBranches.map((branch) => (
            <div
              key={branch.branchCode}
              className="border border-slate-200 rounded-lg p-3 bg-slate-50/60 flex items-center justify-between"
            >
              <div>
                <div className="text-sm font-bold text-slate-900">
                  {String(branch.sortOrder).padStart(2, '0')}. Cơ sở {branch.branchName}
                </div>
                <div className="text-xs text-slate-500 mt-0.5">{branch.managerName}</div>
              </div>
              <span className="font-mono text-xs text-slate-500">{branch.branchCode}</span>
            </div>
          ))}
        </div>

        {/* Desktop Table */}
        <div className="hidden sm:block overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                <th className="py-2.5 px-3 w-16">Thứ tự</th>
                <th className="py-2.5 px-3">Tên cơ sở</th>
                <th className="py-2.5 px-3">Mã định danh</th>
                <th className="py-2.5 px-3">Đơn vị / Quản lý phụ trách</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {sortedBranches.map((branch) => (
                <tr key={branch.branchCode} className="hover:bg-slate-50">
                  <td className="py-2.5 px-3 font-mono text-xs text-slate-500">
                    {String(branch.sortOrder).padStart(2, '0')}
                  </td>
                  <td className="py-2.5 px-3 font-medium text-slate-900">{branch.branchName}</td>
                  <td className="py-2.5 px-3 font-mono text-xs text-slate-500">
                    {branch.branchCode}
                  </td>
                  <td className="py-2.5 px-3 text-xs text-slate-600">{branch.managerName}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-4 sm:p-6">
        <h3 className="text-base font-bold text-slate-900 mb-1">Thêm cơ sở mới vào hệ thống</h3>
        <p className="text-xs text-slate-500 mb-5">
          Khi mở thêm cơ sở mới, quản lý có thể thêm vào danh mục để cơ sở đó xuất hiện trong biểu mẫu báo cáo hàng ngày.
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
              className="min-h-[44px] w-full text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white text-slate-900 focus:outline-none focus:border-blue-800"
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
              className="min-h-[44px] w-full text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white text-slate-900 focus:outline-none focus:border-blue-800"
            />
          </div>

          {statusMessage && (
            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-900 flex items-center gap-2">
              <Check className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>{statusMessage}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={isSaving}
            className="min-h-[46px] w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{isSaving ? 'Đang lưu...' : 'Thêm cơ sở vào hệ thống'}</span>
          </button>
        </form>
      </div>
    </div>
  );
};
