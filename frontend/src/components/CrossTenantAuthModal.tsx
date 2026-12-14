import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Building2,
  Calendar,
  Check,
  KeyRound,
  Loader2,
  Shield,
  ShieldCheck,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import type {
  CrossTenantAccessItemIn,
  CrossTenantEnterpriseAccess,
  CrossTenantMemberAccess,
  EnterpriseMember,
  TenantRole,
} from '../types/api';
import { ModalPortal, ToggleSwitch, useToast } from './ui/Feedback';

interface Props {
  open: boolean;
  member: EnterpriseMember | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

interface TenantDraft {
  enabled: boolean;
  role: TenantRole;
  status: 'active' | 'disabled';
  sealMap: Record<string, string>;
  expiredIds: string[];
}

const ROLE_OPTIONS: { value: TenantRole; label: string }[] = [
  { value: 'owner', label: '企业管理员' },
  { value: 'seal_admin', label: '印章管理员' },
  { value: 'operator', label: '用印经办人' },
  { value: 'viewer', label: '只读审计员' },
];

const SEAL_TYPE_LABELS: Record<string, string> = {
  official: '公司公章',
  contract: '合同章',
  finance: '财务章',
  legal_person: '法人章',
};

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

function normalizeRole(role?: string | null): TenantRole {
  if (role === 'owner' || role === 'seal_admin' || role === 'operator' || role === 'viewer') {
    return role;
  }
  return 'operator';
}

function buildInitialDrafts(tenants: CrossTenantEnterpriseAccess[]): Record<string, TenantDraft> {
  const result: Record<string, TenantDraft> = {};
  for (const t of tenants) {
    const sealMap: Record<string, string> = {};
    const expiredIds: string[] = [];
    for (const g of t.grants) {
      sealMap[g.seal_id] = isoToDateInput(g.expires_at);
      if (g.is_expired) expiredIds.push(g.seal_id);
    }
    result[t.tenant_id] = {
      enabled: t.is_member,
      role: normalizeRole(t.role),
      status: t.status === 'disabled' ? 'disabled' : 'active',
      sealMap,
      expiredIds,
    };
  }
  return result;
}

export const CrossTenantAuthModal: React.FC<Props> = ({ open, member, onClose, onSaved }) => {
  const { showToast } = useToast();
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [data, setData] = useState<CrossTenantMemberAccess | null>(null);
  const [drafts, setDrafts] = useState<Record<string, TenantDraft>>({});

  useEffect(() => {
    if (!open || !member) return;
    let cancelled = false;
    setLoading(true);
    setError('');
    setData(null);

    api
      .getMemberCrossTenantAccess(member.member_id)
      .then(res => {
        if (cancelled) return;
        setData(res);
        setDrafts(buildInitialDrafts(res.tenants));
      })
      .catch(err => {
        if (!cancelled) setError(err instanceof Error ? err.message : '加载跨企业授权信息失败');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, member?.member_id]);

  function updateDraft(tenantId: string, updater: (prev: TenantDraft) => TenantDraft) {
    setDrafts(prev => {
      const cur = prev[tenantId];
      if (!cur) return prev;
      return { ...prev, [tenantId]: updater(cur) };
    });
  }

  function toggleSeal(tenantId: string, sealId: string) {
    updateDraft(tenantId, cur => {
      const nextMap = { ...cur.sealMap };
      if (sealId in nextMap) delete nextMap[sealId];
      else nextMap[sealId] = '';
      return {
        ...cur,
        sealMap: nextMap,
        expiredIds: cur.expiredIds.filter(id => id !== sealId),
      };
    });
  }

  function updateSealExpiry(tenantId: string, sealId: string, dateStr: string) {
    updateDraft(tenantId, cur => ({
      ...cur,
      sealMap: { ...cur.sealMap, [sealId]: dateStr },
      expiredIds: cur.expiredIds.filter(id => id !== sealId),
    }));
  }

  async function handleSave() {
    if (!member || !data || saving) return;
    setSaving(true);
    setError('');
    try {
      const items: CrossTenantAccessItemIn[] = data.tenants.map(t => {
        const d = drafts[t.tenant_id];
        const enabled = d ? d.enabled : t.is_member;
        const role = d ? d.role : normalizeRole(t.role);
        const status = d ? d.status : t.status === 'disabled' ? 'disabled' : 'active';
        const grants =
          enabled && role === 'operator' && d
            ? Object.entries(d.sealMap).map(([seal_id, dateStr]) => ({
                seal_id,
                expires_at: dateInputToEndOfDayIso(dateStr),
              }))
            : [];
        return {
          tenant_id: t.tenant_id,
          enabled,
          role,
          status,
          grants,
        };
      });

      const updated = await api.putMemberCrossTenantAccess(member.member_id, items);
      await onSaved();

      const joinedCount = updated.tenants.filter(t => t.is_member && t.status === 'active').length;
      const grantCount = updated.tenants.reduce((sum, t) => {
        if (!t.is_member || t.status !== 'active') return sum;
        if (t.role === 'owner' || t.role === 'seal_admin') {
          return sum + t.seals.filter(s => s.status === 'active').length;
        }
        if (t.role === 'operator') {
          return sum + t.grants.filter(g => !g.is_expired && g.seal_status === 'active').length;
        }
        return sum;
      }, 0);

      showToast(
        `已更新「${updated.display_name}」在 ${joinedCount} 家企业的归属与公章授权（共可用 ${grantCount} 枚公章）`,
        'success'
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存跨企业公章授权失败');
    } finally {
      setSaving(false);
    }
  }

  const enabledTenantCount = data
    ? data.tenants.filter(t => drafts[t.tenant_id]?.enabled).length
    : 0;

  return (
    <ModalPortal open={open && Boolean(member)} onClose={() => !saving && onClose()} closeDisabled={saving}>
      {member && (
        <div className="animate-modal bg-white rounded-2xl max-w-2xl w-full max-h-[90dvh] flex flex-col shadow-2xl border border-slate-200/90 overflow-hidden my-auto">
          {/* 头部 */}
          <div className="px-5 py-4 border-b border-slate-100 flex items-start justify-between gap-3 shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                <KeyRound className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="font-semibold text-sm sm:text-base text-slate-900 truncate">
                  多企业归属与公章授权 · {member.display_name}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                  <span className="font-mono">{member.email}</span>
                  <span> · 同一子账号登录后可在已加入企业间自由切换并使用各自被授权公章</span>
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              aria-label="关闭弹窗"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition disabled:opacity-40"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* 主体 */}
          <div className="flex-1 overflow-y-auto thin-scrollbar p-5 space-y-3.5 text-xs">
            {loading ? (
              <div className="py-14 flex flex-col items-center justify-center gap-2 text-slate-500">
                <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
                <span>正在加载您名下各企业的成员与公章信息...</span>
              </div>
            ) : data ? (
              <>
                <div className="rounded-xl bg-blue-50/70 border border-blue-200/70 px-3.5 py-2.5 text-blue-900 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-blue-600 shrink-0" />
                    <span>
                      仅展示您拥有管理权限的企业（共 <strong className="font-mono">{data.tenants.length}</strong> 家），已为该账号开启{' '}
                      <strong className="font-mono text-blue-700">{enabledTenantCount}</strong> 家企业空间。
                    </span>
                  </div>
                </div>

                <div className="space-y-3">
                  {data.tenants.map(t => {
                    const draft = drafts[t.tenant_id];
                    if (!draft) return null;
                    const canToggleJoin = t.can_manage_membership && !data.is_self;
                    const activeSealCount = t.seals.filter(s => s.status === 'active').length;
                    const isManagerRole = draft.role === 'owner' || draft.role === 'seal_admin';

                    return (
                      <div
                        key={t.tenant_id}
                        className={`rounded-2xl border transition overflow-hidden ${
                          draft.enabled
                            ? 'border-blue-200/90 bg-white shadow-sm shadow-blue-900/[0.03]'
                            : 'border-slate-200/80 bg-slate-50/60'
                        }`}
                      >
                        {/* 企业卡片头 */}
                        <div className="px-4 py-3 flex items-center justify-between gap-3 border-b border-slate-100">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-semibold text-sm text-slate-900 truncate">{t.tenant_name}</span>
                              {t.is_current_tenant && (
                                <span className="px-1.5 py-0.2 rounded bg-blue-100 text-blue-700 text-[10px] font-medium">
                                  当前企业
                                </span>
                              )}
                              {draft.enabled ? (
                                <span
                                  className={`px-1.5 py-0.2 rounded text-[10px] font-medium ${
                                    draft.status === 'active'
                                      ? 'bg-emerald-50 text-emerald-700'
                                      : 'bg-slate-200 text-slate-600'
                                  }`}
                                >
                                  {draft.status === 'active' ? '已加入' : '已停用'}
                                </span>
                              ) : (
                                <span className="px-1.5 py-0.2 rounded bg-slate-200/80 text-slate-500 text-[10px]">
                                  未加入
                                </span>
                              )}
                              {!t.can_manage_membership && (
                                <span className="px-1.5 py-0.2 rounded bg-indigo-50 text-indigo-700 text-[10px]">
                                  仅印章授权权限
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            {canToggleJoin ? (
                              <>
                                <span className="text-[11px] text-slate-500">
                                  {draft.enabled ? '已关联此企业' : '加入此企业'}
                                </span>
                                <ToggleSwitch
                                  size="sm"
                                  checked={draft.enabled}
                                  disabled={saving}
                                  ariaLabel={`在${t.tenant_name}中启用或移出${data.display_name}`}
                                  onChange={next =>
                                    updateDraft(t.tenant_id, cur => ({
                                      ...cur,
                                      enabled: next,
                                      status: next ? 'active' : cur.status,
                                    }))
                                  }
                                />
                              </>
                            ) : (
                              <span className="text-[11px] text-slate-400">
                                {data.is_self ? '当前登录账号' : '不可变更归属'}
                              </span>
                            )}
                          </div>
                        </div>

                        {/* 企业卡片内容 */}
                        {draft.enabled && (
                          <div className="p-4 space-y-3">
                            {/* 角色与状态栏 */}
                            <div className="flex flex-wrap items-center justify-between gap-2.5">
                              <div className="flex items-center gap-2">
                                <span className="text-slate-500">企业角色</span>
                                <select
                                  disabled={!t.can_manage_membership || saving}
                                  value={draft.role}
                                  onChange={e =>
                                    updateDraft(t.tenant_id, cur => ({
                                      ...cur,
                                      role: e.target.value as TenantRole,
                                    }))
                                  }
                                  className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-800 focus:outline-none focus:border-blue-500 disabled:bg-slate-50 disabled:text-slate-500"
                                >
                                  {ROLE_OPTIONS.map(opt => (
                                    <option key={opt.value} value={opt.value}>
                                      {opt.label}
                                    </option>
                                  ))}
                                </select>
                              </div>

                              {t.can_manage_membership && !data.is_self && (
                                <div className="flex items-center gap-2">
                                  <span className="text-slate-500">账号状态</span>
                                  <button
                                    type="button"
                                    disabled={saving}
                                    onClick={() =>
                                      updateDraft(t.tenant_id, cur => ({
                                        ...cur,
                                        status: cur.status === 'active' ? 'disabled' : 'active',
                                      }))
                                    }
                                    className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium transition ${
                                      draft.status === 'active'
                                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                                        : 'border-slate-200 bg-slate-100 text-slate-600 hover:bg-slate-200'
                                    }`}
                                  >
                                    {draft.status === 'active' ? '正常（点击停用）' : '已停用（点击恢复）'}
                                  </button>
                                </div>
                              )}
                            </div>

                            {/* 公章授权列表 */}
                            {isManagerRole ? (
                              <div className="rounded-xl bg-emerald-50/70 border border-emerald-200/70 px-3 py-2 text-emerald-800 flex items-center gap-2">
                                <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                                <span>
                                  该角色默认拥有本企业全部启用印章的使用权（当前共 {activeSealCount} 枚启用印章），无需逐枚勾选。
                                </span>
                              </div>
                            ) : draft.role === 'viewer' ? (
                              <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3 py-2 text-slate-500">
                                只读审计员无用印权限，如需授予公章请先将角色调整为「用印经办人」。
                              </div>
                            ) : t.seals.length === 0 ? (
                              <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/80 px-3 py-3 text-center text-slate-500">
                                该企业尚未入库任何电子章，成员加入后可待入库印章时再行授权。
                              </div>
                            ) : (
                              <div className="space-y-2">
                                <div className="flex items-center justify-between text-[11px] text-slate-500">
                                  <span>选择可使用的公章</span>
                                  <span>
                                    已选 <strong className="font-mono text-blue-600">{Object.keys(draft.sealMap).length}</strong> /{' '}
                                    {t.seals.length} 枚
                                  </span>
                                </div>
                                <div className="space-y-1.5">
                                  {t.seals.map(seal => {
                                    const checked = seal.id in draft.sealMap;
                                    const isExpired = draft.expiredIds.includes(seal.id);
                                    return (
                                      <div
                                        key={seal.id}
                                        className={`rounded-xl border p-2.5 transition ${
                                          checked
                                            ? 'border-blue-300 bg-blue-50/40'
                                            : 'border-slate-200/80 bg-white hover:border-slate-300'
                                        }`}
                                      >
                                        <div className="flex items-center justify-between gap-2.5 flex-wrap sm:flex-nowrap">
                                          <button
                                            type="button"
                                            disabled={saving}
                                            onClick={() => toggleSeal(t.tenant_id, seal.id)}
                                            className="flex items-center gap-2.5 min-w-0 flex-1 text-left"
                                          >
                                            <span
                                              className={`w-4 h-4 rounded flex items-center justify-center border shrink-0 ${
                                                checked
                                                  ? 'bg-blue-600 border-blue-600 text-white'
                                                  : 'border-slate-300 bg-white'
                                              }`}
                                            >
                                              {checked && <Check className="w-3 h-3" />}
                                            </span>
                                            {t.is_current_tenant ? (
                                              <div className="w-8 h-8 rounded-lg border border-slate-200 checkerboard flex items-center justify-center p-1 shrink-0">
                                                <img
                                                  src={api.sealImageUrl(seal.id, false)}
                                                  alt={seal.name}
                                                  className="max-w-full max-h-full object-contain"
                                                />
                                              </div>
                                            ) : (
                                              <div className="w-8 h-8 rounded-lg border border-red-200/80 bg-red-50/70 text-red-600 flex items-center justify-center shrink-0">
                                                <Shield className="w-4 h-4" />
                                              </div>
                                            )}
                                            <div className="min-w-0">
                                              <div className="flex items-center gap-1.5 flex-wrap">
                                                <span className="font-semibold text-slate-900 truncate">{seal.name}</span>
                                                <span className="px-1.5 py-0.2 rounded bg-slate-100 text-slate-500 text-[10px]">
                                                  {SEAL_TYPE_LABELS[seal.seal_type] || seal.seal_type}
                                                </span>
                                                {seal.status !== 'active' && (
                                                  <span className="px-1.5 py-0.2 rounded bg-slate-200 text-slate-600 text-[10px]">
                                                    已冻结
                                                  </span>
                                                )}
                                                {checked && isExpired && (
                                                  <span className="px-1.5 py-0.2 rounded bg-red-100 text-red-700 text-[10px]">
                                                    授权已过期
                                                  </span>
                                                )}
                                              </div>
                                              <div className="text-[11px] text-slate-400 truncate">{seal.entity_name}</div>
                                            </div>
                                          </button>

                                          {checked && (
                                            <div className="flex items-center gap-1.5 shrink-0 pl-6 sm:pl-0">
                                              <Calendar className="w-3.5 h-3.5 text-slate-400 hidden sm:block" />
                                              <input
                                                type="date"
                                                disabled={saving}
                                                value={draft.sealMap[seal.id] || ''}
                                                onChange={e => updateSealExpiry(t.tenant_id, seal.id, e.target.value)}
                                                title="留空表示长期有效"
                                                className="px-2 py-1 rounded-lg border border-slate-200 bg-white text-[11px] font-mono text-slate-700"
                                              />
                                              {draft.sealMap[seal.id] ? (
                                                <button
                                                  type="button"
                                                  disabled={saving}
                                                  onClick={() => updateSealExpiry(t.tenant_id, seal.id, '')}
                                                  className="text-[11px] text-slate-400 hover:text-blue-600 px-1"
                                                  title="改为长期有效"
                                                >
                                                  长期
                                                </button>
                                              ) : (
                                                <span className="text-[10px] text-emerald-600 font-medium whitespace-nowrap">
                                                  长期
                                                </span>
                                              )}
                                            </div>
                                          )}
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            ) : null}

            {error && (
              <div className="flex items-start gap-2 px-3 py-2.5 rounded-lg bg-red-50 text-red-700 border border-red-200">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}
          </div>

          {/* 底部操作栏 */}
          <div className="px-5 py-3.5 bg-slate-50/80 border-t border-slate-100 flex items-center justify-between gap-2 shrink-0 pb-safe">
            <span className="text-[11px] text-slate-500">
              {data ? `共配置 ${enabledTenantCount} / ${data.tenants.length} 家企业空间` : ''}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={onClose}
                className="px-3.5 py-2 sm:py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-medium"
              >
                取消
              </button>
              <button
                type="button"
                disabled={loading || saving || !data}
                onClick={handleSave}
                className="inline-flex items-center gap-1.5 px-4 py-2 sm:py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-50"
              >
                {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {saving ? '保存中...' : '保存多企业授权'}
              </button>
            </div>
          </div>
        </div>
      )}
    </ModalPortal>
  );
};
