import React, { useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  CreditCard,
  Landmark,
  Loader2,
  Pencil,
  Plus,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../../api/client';
import type { BankAccountItem, EnterpriseProfile } from '../../types/api';
import { ConfirmDialog, ModalPortal, ToggleSwitch, useToast } from '../ui/Feedback';

const LABEL_PRESETS = ['基本户', '一般户', '专用户', '外币户'];

function formatAccountNo(raw: string): string {
  const clean = raw.replace(/\s+/g, '');
  return clean.replace(/(.{4})(?=.)/g, '$1 ');
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}

interface Props {
  profile: EnterpriseProfile;
  isOwner: boolean;
  onProfileUpdated: (next: EnterpriseProfile) => void;
}

export const BankAccountsCard: React.FC<Props> = ({ profile, isOwner, onProfileUpdated }) => {
  const { showToast } = useToast();
  const accounts = profile.bank_accounts || [];

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [label, setLabel] = useState('基本户');
  const [accountName, setAccountName] = useState('');
  const [bankName, setBankName] = useState('');
  const [accountNo, setAccountNo] = useState('');
  const [branchCode, setBranchCode] = useState('');
  const [remark, setRemark] = useState('');
  const [isDefault, setIsDefault] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  const [busyId, setBusyId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<BankAccountItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const inputClass =
    'w-full px-3 py-2 sm:py-1.5 rounded-lg border border-slate-200 bg-white text-base sm:text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 transition disabled:bg-slate-50 disabled:text-slate-500';

  function markCopied(key: string) {
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey(prev => (prev === key ? null : prev));
    }, 1800);
  }

  function openCreateModal() {
    setEditingId(null);
    setLabel(accounts.length === 0 ? '基本户' : '一般户');
    setAccountName(profile.name || '');
    setBankName('');
    setAccountNo('');
    setBranchCode('');
    setRemark('');
    setIsDefault(accounts.length === 0);
    setFormError('');
    setModalOpen(true);
  }

  function openEditModal(item: BankAccountItem) {
    setEditingId(item.id);
    setLabel(item.label || '');
    setAccountName(item.account_name);
    setBankName(item.bank_name);
    setAccountNo(item.account_no);
    setBranchCode(item.branch_code || '');
    setRemark(item.remark || '');
    setIsDefault(item.is_default);
    setFormError('');
    setModalOpen(true);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!isOwner || saving) return;

    const cleanName = accountName.trim();
    const cleanBank = bankName.trim();
    const cleanNo = accountNo.replace(/\s+/g, '').trim();
    if (!cleanName || !cleanBank || cleanNo.length < 4) {
      setFormError('请完整填写开户名、开户银行及有效银行账号（至少 4 位）');
      return;
    }

    setSaving(true);
    setFormError('');
    try {
      const nextItem: BankAccountItem = {
        id: editingId || '',
        label: label.trim(),
        account_name: cleanName,
        bank_name: cleanBank,
        account_no: cleanNo,
        branch_code: branchCode.replace(/\s+/g, '').trim(),
        remark: remark.trim(),
        is_default: isDefault,
      };

      let nextList: BankAccountItem[];
      if (editingId) {
        nextList = accounts.map(acc =>
          acc.id === editingId
            ? nextItem
            : isDefault
              ? { ...acc, is_default: false }
              : acc
        );
      } else {
        const base = isDefault ? accounts.map(acc => ({ ...acc, is_default: false })) : accounts;
        nextList = [...base, nextItem];
      }

      const updated = await api.updateEnterpriseProfile({ bank_accounts: nextList });
      onProfileUpdated(updated);
      setModalOpen(false);
      showToast(editingId ? '银行收款账号已更新' : '银行收款账号已添加', 'success');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : '保存收款账号失败');
    } finally {
      setSaving(false);
    }
  }

  async function handleSetDefault(target: BankAccountItem) {
    if (!isOwner || busyId || target.is_default) return;
    setBusyId(target.id);
    try {
      const nextList = accounts.map(acc => ({ ...acc, is_default: acc.id === target.id }));
      const updated = await api.updateEnterpriseProfile({ bank_accounts: nextList });
      onProfileUpdated(updated);
      showToast(`已将「${target.bank_name}」设为默认收款账号`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '设置默认账号失败', 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      const nextList = accounts.filter(acc => acc.id !== deleteTarget.id);
      const updated = await api.updateEnterpriseProfile({ bank_accounts: nextList });
      onProfileUpdated(updated);
      setDeleteTarget(null);
      showToast('已删除银行收款账号', 'info');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '删除收款账号失败', 'error');
    } finally {
      setDeleting(false);
    }
  }

  async function handleCopyAccount(acc: BankAccountItem) {
    const lines = [
      `户名：${acc.account_name}`,
      `开户银行：${acc.bank_name}`,
      `银行账号：${acc.account_no}`,
    ];
    if (acc.branch_code) lines.push(`联行号：${acc.branch_code}`);
    if (acc.remark) lines.push(`备注：${acc.remark}`);
    const ok = await copyText(lines.join('\n'));
    if (ok) {
      markCopied(`acc_${acc.id}`);
      showToast('已复制该条收款账号信息', 'success');
    } else {
      showToast('复制失败，请手动选中复制', 'error');
    }
  }

  async function handleCopyInvoiceBundle() {
    const defAcc = accounts.find(a => a.is_default) || accounts[0];
    const lines = [`企业名称：${profile.name}`];
    if (profile.credit_code) lines.push(`纳税人识别号：${profile.credit_code}`);
    if (profile.address) lines.push(`注册地址：${profile.address}`);
    if (profile.contact_phone) lines.push(`联系电话：${profile.contact_phone}`);
    if (defAcc) {
      lines.push(`开户银行：${defAcc.bank_name}`);
      lines.push(`银行账号：${defAcc.account_no}`);
      if (defAcc.branch_code) lines.push(`联行号：${defAcc.branch_code}`);
    }
    const ok = await copyText(lines.join('\n'));
    if (ok) {
      markCopied('invoice_bundle');
      showToast('已一键复制企业开票与默认收款信息', 'success');
    } else {
      showToast('复制失败，请手动选中复制', 'error');
    }
  }

  return (
    <div className="bg-white border border-slate-200/90 rounded-2xl p-5 shadow-sm shadow-slate-900/[0.02] space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-3 border-b border-slate-100">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold text-slate-900">银行收款账号</h2>
            <span className="px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-500 text-[10px] font-mono">
              {accounts.length} 个
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            管理对公收款与开票银行账户，支持多账号维护与一键复制给合同相对方。
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          {(accounts.length > 0 || profile.credit_code) && (
            <button
              type="button"
              onClick={handleCopyInvoiceBundle}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:border-blue-300 hover:text-blue-700 text-slate-700 text-xs font-medium transition"
            >
              {copiedKey === 'invoice_bundle' ? (
                <Check className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <Copy className="w-3.5 h-3.5 text-slate-400" />
              )}
              复制开票/收款信息
            </button>
          )}
          {isOwner && accounts.length < 20 && (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-sm transition"
            >
              <Plus className="w-3.5 h-3.5" />
              添加收款账号
            </button>
          )}
        </div>
      </div>

      {accounts.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 py-8 px-4 text-center space-y-2.5">
          <div className="w-10 h-10 rounded-xl bg-white border border-slate-200/80 text-slate-400 flex items-center justify-center mx-auto">
            <Landmark className="w-5 h-5" />
          </div>
          <div className="text-xs text-slate-500">
            {isOwner
              ? '暂未维护银行收款账号，添加后可随时一键复制给客户打款或开票。'
              : '企业管理员暂未维护银行收款账号信息。'}
          </div>
          {isOwner && (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-white border border-slate-200 hover:border-blue-300 text-blue-600 text-xs font-semibold shadow-sm transition"
            >
              <Plus className="w-3.5 h-3.5" />
              新增首个收款账号
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-2.5">
          {accounts.map(acc => {
            const isBusy = busyId === acc.id;
            const isCopied = copiedKey === `acc_${acc.id}`;
            return (
              <div
                key={acc.id}
                className={`rounded-xl border p-3.5 transition ${
                  acc.is_default
                    ? 'border-blue-200/90 bg-blue-50/25'
                    : 'border-slate-200/90 bg-white hover:border-slate-300'
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-xs font-semibold text-slate-900 break-all">{acc.account_name}</span>
                      {acc.is_default && (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-blue-600 text-white text-[10px] font-medium">
                          <Star className="w-2.5 h-2.5 fill-current" />
                          默认收款
                        </span>
                      )}
                      {acc.label && (
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200/80 text-slate-600 text-[10px] font-medium">
                          {acc.label}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0 flex-wrap">
                    <button
                      type="button"
                      onClick={() => handleCopyAccount(acc)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 bg-white hover:border-blue-300 hover:text-blue-700 text-slate-600 text-[11px] font-medium transition"
                    >
                      {isCopied ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                      {isCopied ? '已复制' : '复制'}
                    </button>
                    {isOwner && !acc.is_default && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleSetDefault(acc)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 bg-white hover:border-blue-300 hover:text-blue-700 text-slate-600 text-[11px] font-medium transition disabled:opacity-50"
                      >
                        {isBusy && <Loader2 className="w-3 h-3 animate-spin" />}
                        设为默认
                      </button>
                    )}
                    {isOwner && (
                      <>
                        <button
                          type="button"
                          onClick={() => openEditModal(acc)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-blue-600 hover:bg-blue-50 transition"
                          title="编辑收款账号"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(acc)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition"
                          title="删除收款账号"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <div className="mt-2.5 pt-2.5 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 text-xs">
                  <div>
                    <div className="text-[11px] text-slate-400">开户银行</div>
                    <div className="text-slate-800 font-medium mt-0.5 break-all">{acc.bank_name}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-400">银行账号</div>
                    <div className="mt-0.5 flex items-center gap-1.5">
                      <span className="font-mono font-semibold text-slate-900 tracking-wide break-all">
                        {formatAccountNo(acc.account_no)}
                      </span>
                      <button
                        type="button"
                        onClick={async () => {
                          const ok = await copyText(acc.account_no);
                          if (ok) {
                            markCopied(`no_${acc.id}`);
                            showToast('已复制银行账号', 'success');
                          }
                        }}
                        className="p-1 rounded text-slate-400 hover:text-blue-600 hover:bg-blue-50 transition shrink-0"
                        title="仅复制账号"
                      >
                        {copiedKey === `no_${acc.id}` ? (
                          <Check className="w-3 h-3 text-emerald-600" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                      </button>
                    </div>
                  </div>
                  {acc.branch_code && (
                    <div>
                      <div className="text-[11px] text-slate-400">联行号</div>
                      <div className="font-mono text-slate-700 mt-0.5">{acc.branch_code}</div>
                    </div>
                  )}
                  {acc.remark && (
                    <div className={acc.branch_code ? '' : 'sm:col-span-2'}>
                      <div className="text-[11px] text-slate-400">备注</div>
                      <div className="text-slate-600 mt-0.5 break-all">{acc.remark}</div>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 新增 / 编辑银行收款账号弹窗 */}
      <ModalPortal open={modalOpen} onClose={() => !saving && setModalOpen(false)} closeDisabled={saving}>
        <div className="animate-modal bg-white rounded-2xl max-w-lg w-full max-h-[90dvh] flex flex-col shadow-2xl border border-slate-200/90 overflow-hidden my-auto">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between shrink-0">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
                <CreditCard className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-semibold text-sm sm:text-base text-slate-900">
                  {editingId ? '编辑银行收款账号' : '添加银行收款账号'}
                </h3>
                <p className="text-[11px] text-slate-500">用于合同打款与发票抬头信息留存，支持企业内一键复制</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => !saving && setModalOpen(false)}
              className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <form
            id="bank-account-form"
            onSubmit={handleSubmit}
            className="flex-1 overflow-y-auto thin-scrollbar p-5 space-y-3.5 text-xs"
          >
            <div>
              <label className="block font-medium text-slate-700 mb-1">
                账户名称 / 开户名 <span className="text-red-500">*</span>
              </label>
              <input
                required
                value={accountName}
                onChange={e => setAccountName(e.target.value)}
                placeholder="请输入对公户名（通常与企业全称一致）"
                className={inputClass}
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">
                开户银行 <span className="text-red-500">*</span>
              </label>
              <input
                required
                value={bankName}
                onChange={e => setBankName(e.target.value)}
                placeholder="例如：招商银行股份有限公司深圳高新园支行"
                className={inputClass}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  银行账号 <span className="text-red-500">*</span>
                </label>
                <input
                  required
                  value={accountNo}
                  onChange={e => setAccountNo(e.target.value)}
                  placeholder="请输入完整对公银行账号"
                  className={`${inputClass} font-mono`}
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">开户行联行号（可选）</label>
                <input
                  value={branchCode}
                  onChange={e => setBranchCode(e.target.value)}
                  placeholder="例如：308584001012"
                  className={`${inputClass} font-mono`}
                />
              </div>
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">账户标签（可选）</label>
              <div className="flex flex-wrap gap-1.5 mb-2">
                {LABEL_PRESETS.map(preset => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setLabel(preset)}
                    className={`px-2.5 py-1 rounded-lg border text-[11px] transition ${
                      label === preset
                        ? 'border-blue-400 bg-blue-50 text-blue-700 font-medium'
                        : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
              <input
                value={label}
                onChange={e => setLabel(e.target.value)}
                placeholder="例如：基本户、一般户、项目专户"
                maxLength={40}
                className={inputClass}
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">备注说明（可选）</label>
              <input
                value={remark}
                onChange={e => setRemark(e.target.value)}
                placeholder="例如：对公收款及增值税专票开票默认账户"
                maxLength={200}
                className={inputClass}
              />
            </div>

            <div className="flex items-center justify-between rounded-xl bg-slate-50 border border-slate-200/80 px-3.5 py-2.5">
              <div>
                <div className="font-medium text-slate-800">设为默认收款账号</div>
                <div className="text-[11px] text-slate-500">一键复制企业开票信息时将优先附带此账号</div>
              </div>
              <ToggleSwitch checked={isDefault} onChange={setIsDefault} ariaLabel="设为默认收款账号" />
            </div>

            {formError && (
              <div className="flex items-start gap-2 px-3 py-2.5 rounded-lg bg-red-50 text-red-700 border border-red-200">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{formError}</span>
              </div>
            )}
          </form>

          <div className="px-5 py-3.5 bg-slate-50/80 border-t border-slate-100 flex justify-end gap-2 shrink-0 pb-safe">
            <button
              type="button"
              disabled={saving}
              onClick={() => setModalOpen(false)}
              className="px-3.5 py-2 sm:py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-medium"
            >
              取消
            </button>
            <button
              type="submit"
              form="bank-account-form"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 sm:py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-50"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {editingId ? '保存修改' : '确认添加'}
            </button>
          </div>
        </div>
      </ModalPortal>

      {/* 删除确认框 */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="确认删除该银行收款账号？"
        description={
          deleteTarget
            ? `将移除「${deleteTarget.bank_name}」（${formatAccountNo(deleteTarget.account_no)}）。删除后可随时重新添加。`
            : ''
        }
        confirmLabel="确认删除"
        danger
        loading={deleting}
        onConfirm={confirmDelete}
        onCancel={() => !deleting && setDeleteTarget(null)}
      />
    </div>
  );
};
