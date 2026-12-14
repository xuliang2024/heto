import React, { useEffect, useState } from 'react';
import { AlertCircle, Calendar, Check, Loader2, ShieldCheck, Users, X } from 'lucide-react';
import { api } from '../api/client';
import type { EnterpriseMember, SealItem } from '../types/api';
import { ModalPortal, useToast } from './ui/Feedback';

interface Props {
  open: boolean;
  seal: SealItem | null;
  members?: EnterpriseMember[];
  onClose: () => void;
  onSaved: () => Promise<void>;
  onGoAddMember?: () => void;
}

function isoToDateInput(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function dateInputToEndOfDayIso(dateStr: string): string | null {
  if (!dateStr.trim()) return null;
  const d = new Date(`${dateStr}T23:59:59`);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

export const SealAuthModal: React.FC<Props> = ({
  open,
  seal,
  members: externalMembers,
  onClose,
  onSaved,
  onGoAddMember,
}) => {
  const { showToast } = useToast();
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [members, setMembers] = useState<EnterpriseMember[]>([]);
  // member_id -> date string ("" 表示长期有效)
  const [selectedMap, setSelectedMap] = useState<Record<string, string>>({});
  const [expiredSet, setExpiredSet] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!open || !seal) return;
    let cancelled = false;
    setLoading(true);
    setError('');

    Promise.all([
      externalMembers ? Promise.resolve(externalMembers) : api.listEnterpriseMembers(),
      api.listSealPermissions(seal.id),
    ])
      .then(([mList, perms]) => {
        if (cancelled) return;
        setMembers(mList);
        const nextMap: Record<string, string> = {};
        const nextExp = new Set<string>();
        for (const p of perms) {
          nextMap[p.member_id] = isoToDateInput(p.expires_at);
          if (p.is_expired) nextExp.add(p.member_id);
        }
        setSelectedMap(nextMap);
        setExpiredSet(nextExp);
      })
      .catch(err => {
        if (!cancelled) setError(err instanceof Error ? err.message : '加载印章授权数据失败');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, seal?.id, externalMembers]);

  const managers = members.filter(m => m.is_seal_manager && m.status === 'active');
  const operators = members.filter(m => m.role === 'operator');
  const selectedCount = Object.keys(selectedMap).length;

  function toggleMember(memberId: string) {
    setSelectedMap(prev => {
      const next = { ...prev };
      if (memberId in next) {
        delete next[memberId];
      } else {
        next[memberId] = '';
      }
      return next;
    });
    setExpiredSet(prev => {
      if (!prev.has(memberId)) return prev;
      const next = new Set(prev);
      next.delete(memberId);
      return next;
    });
  }

  function updateExpiry(memberId: string, val: string) {
    setSelectedMap(prev => ({ ...prev, [memberId]: val }));
    setExpiredSet(prev => {
      if (!prev.has(memberId)) return prev;
      const next = new Set(prev);
      next.delete(memberId);
      return next;
    });
  }

  async function handleSave() {
    if (!seal || saving) return;
    setSaving(true);
    setError('');
    try {
      const grants = Object.entries(selectedMap).map(([member_id, dateStr]) => ({
        member_id,
        expires_at: dateInputToEndOfDayIso(dateStr),
      }));
      await api.putSealPermissions(seal.id, grants);
      await onSaved();
      showToast(`已保存「${seal.name}」的用印授权配置（已授权 ${grants.length} 位经办人）`, 'success');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存用印授权失败');
    } finally {
      setSaving(false);
    }
  }

  return (
    <ModalPortal open={open && Boolean(seal)} onClose={onClose} closeDisabled={saving}>
      {seal && (
        <div className="animate-modal bg-white rounded-2xl max-w-lg w-full max-h-[88dvh] flex flex-col shadow-2xl border border-slate-200/90 overflow-hidden my-auto">
          {/* 头部 */}
          <div className="px-5 py-4 border-b border-slate-100 flex items-start justify-between gap-3 shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-slate-50 border border-slate-200/90 checkerboard flex items-center justify-center p-1.5 shrink-0">
                <img src={api.sealImageUrl(seal.id, false)} alt={seal.name} className="max-w-full max-h-full object-contain" />
              </div>
              <div className="min-w-0">
                <h3 className="font-semibold text-sm sm:text-base text-slate-900 truncate">
                  公章用印授权 · {seal.name}
                </h3>
                <p className="text-[11px] text-slate-500 truncate mt-0.5">{seal.entity_name}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              aria-label="关闭弹窗"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition disabled:opacity-40"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* 主体 */}
          <div className="flex-1 overflow-y-auto thin-scrollbar p-5 space-y-4 text-xs">
            {loading ? (
              <div className="py-12 flex flex-col items-center justify-center gap-2 text-slate-500">
                <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
                <span>正在加载成员与授权信息...</span>
              </div>
            ) : (
              <>
                {/* 默认拥有权限的管理员提示 */}
                <div className="rounded-xl bg-emerald-50/70 border border-emerald-200/70 p-3 space-y-1.5">
                  <div className="flex items-center gap-1.5 text-emerald-800 font-medium">
                    <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                    <span>管理员默认拥有使用权（无需单独勾选）</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {managers.map(m => (
                      <span
                        key={m.member_id}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-emerald-200/80 text-emerald-800 text-[11px]"
                      >
                        <span>{m.display_name}</span>
                        <span className="text-emerald-500 text-[10px]">
                          {m.role === 'owner' ? '企业管理员' : '印章管理员'}
                        </span>
                      </span>
                    ))}
                  </div>
                </div>

                {/* 用印经办人授权勾选 */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-800 inline-flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5 text-slate-400" />
                      用印经办人授权名单
                    </span>
                    <span className="text-[11px] text-slate-500">
                      已选 <strong className="font-mono text-blue-600">{selectedCount}</strong> / {operators.length} 人
                    </span>
                  </div>

                  {operators.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/80 p-5 text-center space-y-2">
                      <div className="text-slate-500">当前企业还没有「用印经办人」角色的成员</div>
                      {onGoAddMember && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onGoAddMember();
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-medium transition"
                        >
                          前往企业管理添加成员
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {operators.map(m => {
                        const checked = m.member_id in selectedMap;
                        const isExpired = expiredSet.has(m.member_id);
                        const disabledMember = m.status !== 'active';
                        return (
                          <div
                            key={m.member_id}
                            className={`rounded-xl border p-3 transition ${
                              checked
                                ? 'border-blue-300 bg-blue-50/40'
                                : 'border-slate-200/90 bg-white hover:border-slate-300'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2.5">
                              <button
                                type="button"
                                onClick={() => toggleMember(m.member_id)}
                                className="flex items-center gap-2.5 min-w-0 flex-1 text-left"
                              >
                                <span
                                  className={`w-4 h-4 rounded flex items-center justify-center border transition shrink-0 ${
                                    checked
                                      ? 'bg-blue-600 border-blue-600 text-white'
                                      : 'bg-white border-slate-300'
                                  }`}
                                >
                                  {checked && <Check className="w-3 h-3" />}
                                </span>
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-semibold text-slate-900 truncate">{m.display_name}</span>
                                    {disabledMember && (
                                      <span className="px-1.5 py-0.2 rounded bg-slate-200 text-slate-600 text-[10px]">
                                        已停用
                                      </span>
                                    )}
                                    {checked && isExpired && (
                                      <span className="px-1.5 py-0.2 rounded bg-red-100 text-red-700 text-[10px]">
                                        授权已过期
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[11px] text-slate-400 font-mono truncate">{m.email}</div>
                                </div>
                              </button>

                              {checked && (
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <Calendar className="w-3.5 h-3.5 text-slate-400 hidden sm:block" />
                                  <input
                                    type="date"
                                    value={selectedMap[m.member_id] || ''}
                                    onChange={e => updateExpiry(m.member_id, e.target.value)}
                                    title="留空表示长期有效"
                                    className="px-2 py-1 rounded-lg border border-slate-200 bg-white text-[11px] text-slate-700 font-mono focus:outline-none focus:border-blue-500"
                                  />
                                  {selectedMap[m.member_id] ? (
                                    <button
                                      type="button"
                                      onClick={() => updateExpiry(m.member_id, '')}
                                      className="text-[11px] text-slate-400 hover:text-blue-600 px-1"
                                      title="改为长期有效"
                                    >
                                      长期
                                    </button>
                                  ) : (
                                    <span className="text-[10px] text-emerald-600 font-medium whitespace-nowrap">
                                      长期有效
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {error && (
                  <div className="flex items-start gap-2 px-3 py-2.5 rounded-lg bg-red-50 text-red-700 border border-red-200/80">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{error}</span>
                  </div>
                )}
              </>
            )}
          </div>

          {/* 底部按钮 */}
          <div className="px-5 py-3.5 bg-slate-50/80 border-t border-slate-100 flex items-center justify-end gap-2 shrink-0 pb-safe">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="px-3.5 py-2 sm:py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50 transition disabled:opacity-50"
            >
              取消
            </button>
            <button
              type="button"
              disabled={loading || saving}
              onClick={handleSave}
              className="inline-flex items-center gap-1.5 px-4 py-2 sm:py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-sm transition disabled:opacity-50"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {saving ? '保存中...' : '保存用印授权'}
            </button>
          </div>
        </div>
      )}
    </ModalPortal>
  );
};
