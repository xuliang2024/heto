import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  KeyRound,
  Loader2,
  Plus,
  Search,
  Shield,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import type {
  AuthSession,
  CrossTenantCandidate,
  EnterpriseMember,
  EnterpriseProfile,
  SealItem,
  TenantMembership,
  TenantRole,
} from '../types/api';
import { ConfirmDialog, ModalPortal, ToggleSwitch, useToast } from './ui/Feedback';
import { SealAuthModal } from './SealAuthModal';
import { CrossTenantAuthModal } from './CrossTenantAuthModal';
import { BankAccountsCard } from './enterprise/BankAccountsCard';
import { LicenseGalleryCard } from './enterprise/LicenseGalleryCard';

type SubTab = 'profile' | 'members' | 'permissions';

const ROLE_OPTIONS: { value: TenantRole; label: string; desc: string; badgeClass: string }[] = [
  {
    value: 'owner',
    label: '企业管理员',
    desc: '拥有企业资料、成员角色、印章授权与盖章签发全部权限',
    badgeClass: 'bg-blue-50 text-blue-700 border-blue-200/80',
  },
  {
    value: 'seal_admin',
    label: '印章管理员',
    desc: '可入库/冻结印章、给员工授权公章，并可使用全部启用印章',
    badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200/80',
  },
  {
    value: 'operator',
    label: '用印经办人',
    desc: '可上传合同并盖章，仅能使用管理员显式授权的公章',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
  },
  {
    value: 'viewer',
    label: '只读审计员',
    desc: '仅查看合同台账、水印印章与用印审计存证，不可盖章或修改',
    badgeClass: 'bg-slate-100 text-slate-600 border-slate-200/80',
  },
];

const ROLE_META_MAP: Record<string, { label: string; badgeClass: string }> = Object.fromEntries(
  ROLE_OPTIONS.map(r => [r.value, { label: r.label, badgeClass: r.badgeClass }])
);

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

interface Props {
  session: AuthSession;
  seals: SealItem[];
  initialSubTab?: SubTab;
  openCreateWorkspaceSignal?: number;
  onRefreshWorkspace: () => Promise<void>;
  onSessionChange: (nextSession: AuthSession) => Promise<void>;
  onSwitchTenant: (tenantId: string) => Promise<void>;
  onGoSeals: () => void;
}

export const EnterpriseView: React.FC<Props> = ({
  session,
  seals,
  initialSubTab = 'profile',
  openCreateWorkspaceSignal = 0,
  onRefreshWorkspace,
  onSessionChange,
  onSwitchTenant,
  onGoSeals,
}) => {
  const { showToast } = useToast();
  const currentRole = session.active_tenant.role;
  const isOwner = currentRole === 'owner';
  const isSealManager = currentRole === 'owner' || currentRole === 'seal_admin';

  const [subTab, setSubTab] = useState<SubTab>(initialSubTab);
  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState<EnterpriseProfile | null>(null);
  const [members, setMembers] = useState<EnterpriseMember[]>([]);

  // 企业资料表单
  const [name, setName] = useState('');
  const [creditCode, setCreditCode] = useState('');
  const [legalRep, setLegalRep] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [address, setAddress] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  // 新建企业工作空间弹窗
  const [showCreateWs, setShowCreateWs] = useState(false);
  const [wsName, setWsName] = useState('');
  const [wsCreditCode, setWsCreditCode] = useState('');
  const [wsLegalRep, setWsLegalRep] = useState('');
  const [wsPhone, setWsPhone] = useState('');
  const [wsAddress, setWsAddress] = useState('');
  const [creatingWs, setCreatingWs] = useState(false);
  const [wsError, setWsError] = useState('');

  // 成员管理筛选
  const [memberSearch, setMemberSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<string>('all');
  const [updatingMemberId, setUpdatingMemberId] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<EnterpriseMember | null>(null);
  const [removing, setRemoving] = useState(false);

  // 添加成员弹窗
  const [showAddMember, setShowAddMember] = useState(false);
  const [addEmail, setAddEmail] = useState('');
  const [addRole, setAddRole] = useState<TenantRole>('operator');
  const [addDisplayName, setAddDisplayName] = useState('');
  const [addPhone, setAddPhone] = useState('');
  const [addPassword, setAddPassword] = useState('');
  const [addSealIds, setAddSealIds] = useState<string[]>([]);
  const [addingMember, setAddingMember] = useState(false);
  const [addError, setAddError] = useState('');
  const [candidates, setCandidates] = useState<CrossTenantCandidate[]>([]);
  const [loadingCandidates, setLoadingCandidates] = useState(false);
  const [selectedCandidate, setSelectedCandidate] = useState<CrossTenantCandidate | null>(null);

  // 按成员配置公章授权弹窗（单企业 / 多企业一站式）
  const [authMember, setAuthMember] = useState<EnterpriseMember | null>(null);
  const [crossAuthMember, setCrossAuthMember] = useState<EnterpriseMember | null>(null);
  const [memberSealMap, setMemberSealMap] = useState<Record<string, string>>({});
  const [savingMemberAuth, setSavingMemberAuth] = useState(false);
  const [memberAuthError, setMemberAuthError] = useState('');

  // 按公章配置成员授权弹窗
  const [authSeal, setAuthSeal] = useState<SealItem | null>(null);

  const loadEnterpriseData = useCallback(async () => {
    setLoading(true);
    try {
      const [p, mList] = await Promise.all([api.getEnterpriseProfile(), api.listEnterpriseMembers()]);
      setProfile(p);
      setMembers(mList);
      setName(p.name);
      setCreditCode(p.credit_code);
      setLegalRep(p.legal_representative);
      setContactPhone(p.contact_phone);
      setAddress(p.address);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '加载企业管理数据失败', 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    loadEnterpriseData();
  }, [session.active_tenant.tenant_id, loadEnterpriseData]);

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  useEffect(() => {
    if (openCreateWorkspaceSignal > 0 && isOwner) {
      setSubTab('profile');
      setWsName('');
      setWsCreditCode('');
      setWsLegalRep('');
      setWsPhone('');
      setWsAddress('');
      setWsError('');
      setShowCreateWs(true);
    }
  }, [openCreateWorkspaceSignal, isOwner]);

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!isOwner || savingProfile) return;
    setSavingProfile(true);
    try {
      const updated = await api.updateEnterpriseProfile({
        name: name.trim(),
        credit_code: creditCode.trim(),
        legal_representative: legalRep.trim(),
        contact_phone: contactPhone.trim(),
        address: address.trim(),
      });
      setProfile(updated);
      const refreshedMe = await api.me();
      await onSessionChange(refreshedMe);
      showToast(
        updated.profile_completed ? '企业档案已补全并保存' : '企业信息已更新',
        'success'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : '保存企业信息失败', 'error');
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleCreateWorkspace(e: React.FormEvent) {
    e.preventDefault();
    if (creatingWs) return;
    setWsError('');
    setCreatingWs(true);
    try {
      const nextSession = await api.createWorkspace({
        tenant_name: wsName.trim(),
        credit_code: wsCreditCode.trim(),
        legal_representative: wsLegalRep.trim(),
        contact_phone: wsPhone.trim(),
        address: wsAddress.trim(),
      });
      setShowCreateWs(false);
      await onSessionChange(nextSession);
      showToast(`已创建并切换至新企业空间「${nextSession.active_tenant.tenant_name}」`, 'success');
    } catch (err) {
      setWsError(err instanceof Error ? err.message : '创建企业空间失败');
    } finally {
      setCreatingWs(false);
    }
  }

  function openAddMemberModal() {
    setAddEmail('');
    setAddRole('operator');
    setAddDisplayName('');
    setAddPhone('');
    setAddPassword('');
    setAddSealIds([]);
    setAddError('');
    setSelectedCandidate(null);
    setCandidates([]);
    setShowAddMember(true);

    const hasOtherOwnedTenants = session.memberships.some(
      m => m.role === 'owner' && m.tenant_id !== session.active_tenant.tenant_id
    );
    if (hasOtherOwnedTenants) {
      setLoadingCandidates(true);
      api
        .listCrossTenantCandidates()
        .then(list => setCandidates(list))
        .catch(() => setCandidates([]))
        .finally(() => setLoadingCandidates(false));
    } else {
      setLoadingCandidates(false);
    }
  }

  async function handleAddMember(e: React.FormEvent) {
    e.preventDefault();
    if (addingMember) return;
    setAddError('');
    setAddingMember(true);
    try {
      const res = await api.addEnterpriseMember({
        email: (selectedCandidate ? selectedCandidate.email : addEmail).trim(),
        role: addRole,
        display_name: selectedCandidate ? undefined : addDisplayName.trim() || undefined,
        phone: selectedCandidate ? undefined : addPhone.trim() || undefined,
        password: selectedCandidate ? undefined : addPassword || undefined,
        seal_ids: addRole === 'operator' ? addSealIds : [],
      });
      setShowAddMember(false);
      await Promise.all([loadEnterpriseData(), onRefreshWorkspace()]);
      showToast(
        res.created_new_user
          ? `已创建账号并添加成员「${res.member.display_name}」`
          : `已将已有子账号「${res.member.display_name}」加入本企业（登录后可切换企业）`,
        'success'
      );
    } catch (err) {
      setAddError(err instanceof Error ? err.message : '添加成员失败');
    } finally {
      setAddingMember(false);
    }
  }

  async function handleUpdateRole(member: EnterpriseMember, nextRole: TenantRole) {
    if (updatingMemberId || member.role === nextRole) return;
    setUpdatingMemberId(member.member_id);
    try {
      await api.updateEnterpriseMember(member.member_id, { role: nextRole });
      await Promise.all([loadEnterpriseData(), onRefreshWorkspace()]);
      if (member.user_id === session.user_id) {
        const refreshed = await api.me();
        await onSessionChange(refreshed);
      }
      showToast(`已调整「${member.display_name}」的角色为${ROLE_META_MAP[nextRole]?.label || nextRole}`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '修改成员角色失败', 'error');
    } finally {
      setUpdatingMemberId(null);
    }
  }

  async function handleToggleMemberStatus(member: EnterpriseMember, active: boolean) {
    if (updatingMemberId) return;
    setUpdatingMemberId(member.member_id);
    try {
      await api.updateEnterpriseMember(member.member_id, { status: active ? 'active' : 'disabled' });
      await Promise.all([loadEnterpriseData(), onRefreshWorkspace()]);
      showToast(active ? `已恢复成员「${member.display_name}」` : `已停用成员「${member.display_name}」`, 'info');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '变更成员状态失败', 'error');
    } finally {
      setUpdatingMemberId(null);
    }
  }

  async function confirmRemoveMember() {
    if (!removeTarget || removing) return;
    setRemoving(true);
    try {
      await api.removeEnterpriseMember(removeTarget.member_id);
      setRemoveTarget(null);
      await Promise.all([loadEnterpriseData(), onRefreshWorkspace()]);
      showToast(`已将「${removeTarget.display_name}」移出企业`, 'info');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '移出成员失败', 'error');
    } finally {
      setRemoving(false);
    }
  }

  function openMemberAuthModal(member: EnterpriseMember) {
    const nextMap: Record<string, string> = {};
    for (const g of member.authorized_seals) {
      nextMap[g.seal_id] = isoToDateInput(g.expires_at);
    }
    setMemberSealMap(nextMap);
    setMemberAuthError('');
    setAuthMember(member);
  }

  async function handleSaveMemberAuth() {
    if (!authMember || savingMemberAuth) return;
    setSavingMemberAuth(true);
    setMemberAuthError('');
    try {
      const grants = Object.entries(memberSealMap).map(([seal_id, dateStr]) => ({
        seal_id,
        expires_at: dateInputToEndOfDayIso(dateStr),
      }));
      await api.putMemberSealPermissions(authMember.member_id, grants);
      setAuthMember(null);
      await Promise.all([loadEnterpriseData(), onRefreshWorkspace()]);
      showToast(`已更新「${authMember.display_name}」的公章授权（共 ${grants.length} 枚）`, 'success');
    } catch (err) {
      setMemberAuthError(err instanceof Error ? err.message : '保存成员用印授权失败');
    } finally {
      setSavingMemberAuth(false);
    }
  }

  const activeSeals = seals.filter(s => s.status === 'active');
  const operators = members.filter(m => m.role === 'operator');
  const managersCount = members.filter(m => m.is_seal_manager && m.status === 'active').length;
  const managedTenantsCount = session.memberships.filter(
    m => m.role === 'owner' || m.role === 'seal_admin'
  ).length;
  const hasMultiManagedTenants = isSealManager && managedTenantsCount > 1;

  const filteredMembers = members.filter(m => {
    const q = memberSearch.trim().toLowerCase();
    const hitQ = !q || m.display_name.toLowerCase().includes(q) || m.email.toLowerCase().includes(q);
    const hitR = roleFilter === 'all' || m.role === roleFilter;
    return hitQ && hitR;
  });

  const used = profile?.quota_config?.used_stamps ?? session.active_tenant.quota_config?.used_stamps ?? 0;
  const total = profile?.quota_config?.monthly_stamps ?? session.active_tenant.quota_config?.monthly_stamps ?? 500;
  const quotaPct = Math.min(100, Math.round((used / Math.max(1, total)) * 100));

  const inputClass =
    'w-full px-3 py-2 sm:py-1.5 rounded-lg border border-slate-200 bg-white text-base sm:text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 transition disabled:bg-slate-50 disabled:text-slate-500';

  const subTabs: { key: SubTab; label: string; icon: React.ReactNode; badge?: string | number }[] = [
    {
      key: 'profile',
      label: '企业资料与空间',
      icon: <Building2 className="w-3.5 h-3.5" />,
      badge: profile && !profile.profile_completed ? '待补全' : undefined,
    },
    {
      key: 'members',
      label: '成员与角色',
      icon: <Users className="w-3.5 h-3.5" />,
      badge: members.length || undefined,
    },
    {
      key: 'permissions',
      label: '公章授权管理',
      icon: <KeyRound className="w-3.5 h-3.5" />,
      badge: seals.length || undefined,
    },
  ];

  return (
    <div className="flex-1 p-3.5 sm:p-6 max-w-7xl w-full mx-auto space-y-4 sm:space-y-5">
      {/* 页头 */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-base sm:text-lg font-semibold text-slate-900 tracking-tight">企业管理与公章授权</h1>
            {profile && (
              profile.profile_completed ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200/80 text-emerald-700 text-[11px] font-medium">
                  <CheckCircle2 className="w-3 h-3" />
                  档案已完善
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200/80 text-amber-700 text-[11px] font-medium">
                  <AlertCircle className="w-3 h-3" />
                  企业资料待补全
                </span>
              )
            )}
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            管理当前企业档案、多企业工作空间、团队成员角色，以及精细化控制每位员工的公章使用授权。
          </p>
        </div>

        {isOwner && (
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setWsName('');
                setWsCreditCode('');
                setWsLegalRep('');
                setWsPhone('');
                setWsAddress('');
                setWsError('');
                setShowCreateWs(true);
              }}
              className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:border-blue-300 hover:text-blue-700 text-slate-700 text-xs font-semibold shadow-sm transition"
            >
              <Plus className="w-3.5 h-3.5" />
              新建企业空间
            </button>
            <button
              type="button"
              onClick={openAddMemberModal}
              className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-sm shadow-blue-600/20 transition"
            >
              <UserPlus className="w-3.5 h-3.5" />
              添加成员
            </button>
          </div>
        )}
      </div>

      {/* 子页签切换条 */}
      <div className="bg-white border border-slate-200/90 rounded-2xl p-2 shadow-sm shadow-slate-900/[0.02]">
        <div className="flex items-center gap-1 bg-slate-100/90 p-1 rounded-xl text-xs font-medium overflow-x-auto no-scrollbar">
          {subTabs.map(t => {
            const active = subTab === t.key;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setSubTab(t.key)}
                className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3 sm:px-4 py-1.5 rounded-lg whitespace-nowrap transition-all ${
                  active ? 'bg-white text-blue-700 shadow-sm font-semibold' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span className={active ? 'text-blue-600' : 'text-slate-400'}>{t.icon}</span>
                <span>{t.label}</span>
                {t.badge !== undefined && (
                  <span
                    className={`px-1.5 py-0.2 rounded-full text-[10px] font-medium ${
                      t.badge === '待补全'
                        ? 'bg-amber-100 text-amber-700'
                        : active
                          ? 'bg-blue-50 text-blue-700 font-mono'
                          : 'bg-slate-200/70 text-slate-500 font-mono'
                    }`}
                  >
                    {t.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {loading && !profile ? (
        <div className="bg-white border border-slate-200/90 rounded-2xl py-16 flex flex-col items-center justify-center gap-2 text-slate-500 text-xs">
          <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
          <span>正在加载企业管理信息...</span>
        </div>
      ) : (
        <>
          {/* 子页签 1：企业资料与空间 */}
          {subTab === 'profile' && profile && (
            <div className="space-y-4">
              {/* 4 格统计摘要 */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="bg-white border border-slate-200/90 rounded-2xl p-4 shadow-sm shadow-slate-900/[0.02]">
                  <div className="text-[11px] text-slate-500">活跃成员 / 总数</div>
                  <div className="mt-1.5 flex items-baseline gap-1.5">
                    <span className="text-xl font-bold font-mono text-slate-900">{profile.active_member_count}</span>
                    <span className="text-xs text-slate-400 font-mono">/ {profile.member_count} 人</span>
                  </div>
                </div>
                <div className="bg-white border border-slate-200/90 rounded-2xl p-4 shadow-sm shadow-slate-900/[0.02]">
                  <div className="text-[11px] text-slate-500">启用电子章 / 总数</div>
                  <div className="mt-1.5 flex items-baseline gap-1.5">
                    <span className="text-xl font-bold font-mono text-slate-900">{profile.active_seal_count}</span>
                    <span className="text-xs text-slate-400 font-mono">/ {profile.seal_count} 枚</span>
                  </div>
                </div>
                <div className="bg-white border border-slate-200/90 rounded-2xl p-4 shadow-sm shadow-slate-900/[0.02]">
                  <div className="text-[11px] text-slate-500 flex items-center justify-between">
                    <span>本月用印配额</span>
                    <span className="font-mono text-slate-700">{used}/{total}</span>
                  </div>
                  <div className="mt-2.5 w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${quotaPct >= 90 ? 'bg-red-500' : 'bg-blue-600'}`}
                      style={{ width: `${quotaPct}%` }}
                    />
                  </div>
                  <div className="text-[11px] text-slate-400 mt-1.5">已使用 {quotaPct}%</div>
                </div>
                <div className="bg-white border border-slate-200/90 rounded-2xl p-4 shadow-sm shadow-slate-900/[0.02]">
                  <div className="text-[11px] text-slate-500">租户空间标识</div>
                  <div className="mt-1.5 text-sm font-mono font-semibold text-slate-800 truncate" title={profile.slug}>
                    {profile.slug}
                  </div>
                  <div className="text-[11px] text-emerald-600 mt-1">PostgreSQL RLS 独立隔离</div>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
                {/* 左侧：企业基础档案 + 银行收款账号 + 营业执照证照 */}
                <div className="lg:col-span-2 space-y-4">
                  <form
                    onSubmit={handleSaveProfile}
                    className="bg-white border border-slate-200/90 rounded-2xl p-5 shadow-sm shadow-slate-900/[0.02] space-y-4"
                  >
                  <div className="flex items-start justify-between gap-2 pb-3 border-b border-slate-100">
                    <div>
                      <h2 className="text-sm font-semibold text-slate-900">企业基础档案</h2>
                      <p className="text-xs text-slate-500 mt-0.5">
                        填写统一社会信用代码、法定代表人与联系电话后，企业档案状态将更新为「已完善」。
                      </p>
                    </div>
                    {!isOwner && (
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-500 text-[11px] shrink-0">
                        仅企业管理员可编辑
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
                    <div className="sm:col-span-2">
                      <label className="block font-medium text-slate-700 mb-1">
                        企业全称 <span className="text-red-500">*</span>
                      </label>
                      <input
                        required
                        minLength={2}
                        disabled={!isOwner || savingProfile}
                        value={name}
                        onChange={e => setName(e.target.value)}
                        placeholder="请输入营业执照上的完整企业名称"
                        className={inputClass}
                      />
                    </div>

                    <div>
                      <label className="block font-medium text-slate-700 mb-1">统一社会信用代码</label>
                      <input
                        disabled={!isOwner || savingProfile}
                        value={creditCode}
                        onChange={e => setCreditCode(e.target.value)}
                        placeholder="例如：91440300MA5XXXXXX"
                        className={`${inputClass} font-mono uppercase`}
                      />
                    </div>

                    <div>
                      <label className="block font-medium text-slate-700 mb-1">法定代表人</label>
                      <input
                        disabled={!isOwner || savingProfile}
                        value={legalRep}
                        onChange={e => setLegalRep(e.target.value)}
                        placeholder="请输入法定代表人姓名"
                        className={inputClass}
                      />
                    </div>

                    <div>
                      <label className="block font-medium text-slate-700 mb-1">企业联系电话</label>
                      <input
                        disabled={!isOwner || savingProfile}
                        value={contactPhone}
                        onChange={e => setContactPhone(e.target.value)}
                        placeholder="例如：0755-88886666 或手机号"
                        className={inputClass}
                      />
                    </div>

                    <div>
                      <label className="block font-medium text-slate-700 mb-1">创建时间</label>
                      <input
                        disabled
                        value={new Date(profile.created_at).toLocaleString('zh-CN')}
                        className={`${inputClass} font-mono`}
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block font-medium text-slate-700 mb-1">企业注册 / 办公地址</label>
                      <input
                        disabled={!isOwner || savingProfile}
                        value={address}
                        onChange={e => setAddress(e.target.value)}
                        placeholder="请输入企业详细地址"
                        className={inputClass}
                      />
                    </div>
                  </div>

                  {isOwner && (
                    <div className="pt-2 border-t border-slate-100 flex items-center justify-end">
                      <button
                        type="submit"
                        disabled={savingProfile}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-sm transition disabled:opacity-50"
                      >
                        {savingProfile ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                        {savingProfile ? '正在保存...' : '保存企业资料'}
                      </button>
                    </div>
                  )}
                  </form>

                  <BankAccountsCard
                    profile={profile}
                    isOwner={isOwner}
                    onProfileUpdated={setProfile}
                  />

                  <LicenseGalleryCard
                    licenses={profile.license_files}
                    isOwner={isOwner}
                    onUploaded={created =>
                      setProfile(prev => (prev ? { ...prev, license_files: [...prev.license_files, created] } : prev))
                    }
                    onDeleted={licenseId =>
                      setProfile(prev =>
                        prev ? { ...prev, license_files: prev.license_files.filter(f => f.id !== licenseId) } : prev
                      )
                    }
                  />
                </div>

                {/* 右侧：我加入的企业工作空间 */}
                <div className="bg-white border border-slate-200/90 rounded-2xl p-5 shadow-sm shadow-slate-900/[0.02] flex flex-col justify-between gap-4 lg:sticky lg:top-20">
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <h2 className="text-sm font-semibold text-slate-900">我的企业空间</h2>
                      <span className="text-[11px] text-slate-400 font-mono">{session.memberships.length} 家</span>
                    </div>
                    <div className="space-y-2">
                      {session.memberships.map((m: TenantMembership) => {
                        const isActive = m.tenant_id === session.active_tenant.tenant_id;
                        return (
                          <button
                            key={m.tenant_id}
                            type="button"
                            onClick={() => !isActive && onSwitchTenant(m.tenant_id)}
                            className={`w-full text-left p-3 rounded-xl border transition flex items-center justify-between gap-2 ${
                              isActive
                                ? 'border-blue-300 bg-blue-50/60'
                                : 'border-slate-200/90 hover:border-blue-300 hover:bg-slate-50'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-slate-900 truncate">{m.tenant_name}</div>
                              <div className="flex items-center flex-wrap gap-1.5 mt-1 text-[11px] text-slate-500">
                                <span>{ROLE_META_MAP[m.role]?.label || m.role}</span>
                                <span className="text-slate-300">·</span>
                                {m.role === 'viewer' ? (
                                  <span className="text-slate-400">只读查看</span>
                                ) : m.role === 'operator' ? (
                                  (m.usable_seal_count ?? 0) > 0 ? (
                                    <span className="text-blue-600">已授权 {m.usable_seal_count} 枚公章</span>
                                  ) : (
                                    <span className="text-amber-600">暂未授章</span>
                                  )
                                ) : (
                                  <span className="text-emerald-600">可用 {m.usable_seal_count ?? 0} 枚公章</span>
                                )}
                                {!m.profile_completed && m.role === 'owner' && (
                                  <span className="px-1.5 py-0.2 rounded bg-amber-100 text-amber-700 text-[10px]">
                                    待完善
                                  </span>
                                )}
                              </div>
                            </div>
                            {isActive ? (
                              <span className="px-2 py-0.5 rounded-full bg-blue-600 text-white text-[10px] font-medium shrink-0">
                                当前空间
                              </span>
                            ) : (
                              <span className="text-[11px] text-blue-600 font-medium shrink-0">切换</span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {isOwner && (
                    <button
                      type="button"
                      onClick={() => {
                        setWsName('');
                        setWsCreditCode('');
                        setWsLegalRep('');
                        setWsPhone('');
                        setWsAddress('');
                        setWsError('');
                        setShowCreateWs(true);
                      }}
                      className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl border border-dashed border-blue-300 bg-blue-50/40 hover:bg-blue-50 text-blue-700 text-xs font-semibold transition"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      创建新的子公司 / 企业空间
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* 子页签 2：成员与角色 */}
          {subTab === 'members' && (
            <div className="space-y-4">
              {/* 过滤与搜索 */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 bg-white border border-slate-200/90 rounded-2xl p-2.5 sm:p-3 shadow-sm shadow-slate-900/[0.02]">
                <div className="flex items-center gap-1 bg-slate-100/90 p-1 rounded-xl text-xs font-medium overflow-x-auto no-scrollbar">
                  {[
                    { key: 'all', label: '全部成员', count: members.length },
                    ...ROLE_OPTIONS.map(r => ({
                      key: r.value,
                      label: r.label,
                      count: members.filter(m => m.role === r.value).length,
                    })),
                  ].map(t => {
                    const active = roleFilter === t.key;
                    return (
                      <button
                        key={t.key}
                        type="button"
                        onClick={() => setRoleFilter(t.key)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg whitespace-nowrap transition-all ${
                          active ? 'bg-white text-slate-900 shadow-sm font-semibold' : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <span>{t.label}</span>
                        <span
                          className={`px-1.5 rounded-full text-[10px] font-mono ${
                            active ? 'bg-blue-50 text-blue-700' : 'bg-slate-200/70 text-slate-500'
                          }`}
                        >
                          {t.count}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="relative w-full sm:w-64">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    value={memberSearch}
                    onChange={e => setMemberSearch(e.target.value)}
                    placeholder="搜索成员姓名或邮箱..."
                    className="w-full pl-8 pr-8 py-1.5 rounded-xl border border-slate-200 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
                  />
                  {memberSearch && (
                    <button
                      type="button"
                      onClick={() => setMemberSearch('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* 桌面成员表格 */}
              <div className="hidden md:block bg-white border border-slate-200/90 rounded-2xl overflow-hidden shadow-sm shadow-slate-900/[0.02]">
                <div className="overflow-x-auto thin-scrollbar">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200/90 bg-slate-50/90 text-slate-500">
                        <th className="py-3 px-4 font-medium">成员</th>
                        <th className="py-3 px-4 font-medium">角色</th>
                        <th className="py-3 px-4 font-medium">公章使用权限</th>
                        <th className="py-3 px-4 font-medium">状态</th>
                        <th className="py-3 px-4 font-medium text-right">操作</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredMembers.map(m => {
                        const isSelf = m.user_id === session.user_id;
                        const roleMeta = ROLE_META_MAP[m.role] || {
                          label: m.role,
                          badgeClass: 'bg-slate-100 text-slate-600 border-slate-200',
                        };
                        const busy = updatingMemberId === m.member_id;

                        return (
                          <tr key={m.member_id} className="hover:bg-slate-50/70 transition-colors">
                            <td className="py-3.5 px-4">
                              <div className="flex items-center gap-2.5">
                                <div className="w-8 h-8 rounded-full bg-blue-50 border border-blue-200/80 text-blue-700 font-semibold text-xs flex items-center justify-center shrink-0">
                                  {m.display_name.slice(0, 1)}
                                </div>
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-semibold text-slate-900">{m.display_name}</span>
                                    {isSelf && (
                                      <span className="px-1.5 py-0.2 rounded bg-blue-100 text-blue-700 text-[10px] font-medium">
                                        当前账号
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[11px] text-slate-400 font-mono">{m.email}</div>
                                </div>
                              </div>
                            </td>

                            <td className="py-3.5 px-4 whitespace-nowrap">
                              {isOwner ? (
                                <select
                                  disabled={busy}
                                  value={m.role}
                                  onChange={e => handleUpdateRole(m, e.target.value as TenantRole)}
                                  className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-800 focus:outline-none focus:border-blue-500 disabled:opacity-50"
                                >
                                  {ROLE_OPTIONS.map(opt => (
                                    <option key={opt.value} value={opt.value}>
                                      {opt.label}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <span className={`inline-flex px-2 py-0.5 rounded-md border text-[11px] font-medium ${roleMeta.badgeClass}`}>
                                  {roleMeta.label}
                                </span>
                              )}
                            </td>

                            <td className="py-3.5 px-4 max-w-[340px]">
                              <div className="space-y-1.5">
                                {m.is_seal_manager ? (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200/80 text-emerald-700 text-[11px] font-medium">
                                    <ShieldCheck className="w-3 h-3" />
                                    全部启用印章（管理员默认）
                                  </span>
                                ) : m.role === 'viewer' ? (
                                  <span className="text-slate-400 text-[11px]">只读角色，不可用印</span>
                                ) : m.authorized_seals.length === 0 ? (
                                  <span className="text-amber-600 text-[11px]">暂未授权任何公章</span>
                                ) : (
                                  <div className="flex flex-wrap gap-1">
                                    {m.authorized_seals.map(g => (
                                      <span
                                        key={g.seal_id}
                                        title={g.expires_at ? `有效期至 ${isoToDateInput(g.expires_at)}` : '长期有效'}
                                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] ${
                                          g.is_expired
                                            ? 'bg-red-50 border-red-200 text-red-700 line-through'
                                            : 'bg-blue-50/70 border-blue-200/80 text-blue-700'
                                        }`}
                                      >
                                        <span>{g.seal_name}</span>
                                        {g.is_expired && <span className="text-[10px] no-underline">(过期)</span>}
                                      </span>
                                    ))}
                                  </div>
                                )}

                                {m.other_managed_tenants && m.other_managed_tenants.length > 0 && (
                                  <div className="flex flex-wrap items-center gap-1 pt-0.5">
                                    {m.other_managed_tenants.map(ot => (
                                      <span
                                        key={ot.tenant_id}
                                        title={`${ot.tenant_name}（${ROLE_META_MAP[ot.role]?.label || ot.role}${ot.status !== 'active' ? ' · 已停用' : ` · 可用 ${ot.usable_seal_count} 枚公章`}）`}
                                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] max-w-[200px]"
                                      >
                                        <Building2 className="w-2.5 h-2.5 text-slate-400 shrink-0" />
                                        <span className="truncate">{ot.tenant_name}</span>
                                        <span className="text-slate-400 shrink-0">
                                          {ot.status !== 'active'
                                            ? '已停用'
                                            : ot.role === 'viewer'
                                              ? '只读'
                                              : `${ot.usable_seal_count}章`}
                                        </span>
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </div>
                            </td>

                            <td className="py-3.5 px-4 whitespace-nowrap">
                              <div className="inline-flex items-center gap-2">
                                {isOwner && !isSelf ? (
                                  <ToggleSwitch
                                    size="sm"
                                    checked={m.status === 'active'}
                                    disabled={busy}
                                    onChange={next => handleToggleMemberStatus(m, next)}
                                    ariaLabel={`切换${m.display_name}状态`}
                                  />
                                ) : null}
                                <span
                                  className={`text-[11px] font-medium ${
                                    m.status === 'active' ? 'text-emerald-700' : 'text-slate-400'
                                  }`}
                                >
                                  {m.status === 'active' ? '正常' : '已停用'}
                                </span>
                              </div>
                            </td>

                            <td className="py-3.5 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                {hasMultiManagedTenants && !isSelf ? (
                                  <button
                                    type="button"
                                    onClick={() => setCrossAuthMember(m)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-blue-200 bg-blue-50/70 hover:bg-blue-100 text-blue-700 font-medium transition"
                                  >
                                    <KeyRound className="w-3 h-3" />
                                    多企业授权
                                  </button>
                                ) : isSealManager && m.role === 'operator' ? (
                                  <button
                                    type="button"
                                    onClick={() => openMemberAuthModal(m)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-blue-200 bg-blue-50/70 hover:bg-blue-100 text-blue-700 font-medium transition"
                                  >
                                    <KeyRound className="w-3 h-3" />
                                    授权公章
                                  </button>
                                ) : null}
                                {isOwner && !isSelf && (
                                  <button
                                    type="button"
                                    onClick={() => setRemoveTarget(m)}
                                    className="inline-flex items-center p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition"
                                    title="移出企业"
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
              </div>

              {/* 移动端成员卡片 */}
              <div className="md:hidden space-y-3">
                {filteredMembers.map(m => {
                  const isSelf = m.user_id === session.user_id;
                  const busy = updatingMemberId === m.member_id;
                  return (
                    <div
                      key={m.member_id}
                      className="bg-white border border-slate-200/90 rounded-2xl p-3.5 space-y-3 text-xs shadow-sm"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-semibold text-sm text-slate-900">{m.display_name}</span>
                            {isSelf && (
                              <span className="px-1.5 py-0.2 rounded bg-blue-100 text-blue-700 text-[10px]">当前账号</span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-400 font-mono truncate">{m.email}</div>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${
                            m.status === 'active' ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'
                          }`}
                        >
                          {m.status === 'active' ? '正常' : '已停用'}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-500">企业角色</span>
                        {isOwner ? (
                          <select
                            disabled={busy}
                            value={m.role}
                            onChange={e => handleUpdateRole(m, e.target.value as TenantRole)}
                            className="px-2 py-1 rounded-lg border border-slate-200 bg-white text-xs text-slate-800"
                          >
                            {ROLE_OPTIONS.map(opt => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="font-medium text-slate-800">{ROLE_META_MAP[m.role]?.label || m.role}</span>
                        )}
                      </div>

                      <div className="bg-slate-50 rounded-xl p-2.5 border border-slate-100 space-y-1.5">
                        <div className="text-[11px] text-slate-400">公章使用授权</div>
                        {m.is_seal_manager ? (
                          <div className="text-emerald-700 font-medium">全部启用印章（管理员默认）</div>
                        ) : m.role === 'viewer' ? (
                          <div className="text-slate-400">只读审计员，不可用印</div>
                        ) : m.authorized_seals.length === 0 ? (
                          <div className="text-amber-600">暂未授权公章</div>
                        ) : (
                          <div className="flex flex-wrap gap-1">
                            {m.authorized_seals.map(g => (
                              <span
                                key={g.seal_id}
                                className={`px-2 py-0.5 rounded border text-[11px] ${
                                  g.is_expired
                                    ? 'bg-red-50 border-red-200 text-red-700'
                                    : 'bg-white border-blue-200 text-blue-700'
                                }`}
                              >
                                {g.seal_name}
                              </span>
                            ))}
                          </div>
                        )}
                        {m.other_managed_tenants && m.other_managed_tenants.length > 0 && (
                          <div className="pt-1 border-t border-slate-200/70 flex flex-wrap gap-1">
                            {m.other_managed_tenants.map(ot => (
                              <span
                                key={ot.tenant_id}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-600 text-[10px]"
                              >
                                <Building2 className="w-2.5 h-2.5 text-slate-400" />
                                <span>{ot.tenant_name}</span>
                                <span className="text-slate-400">
                                  {ot.status !== 'active' ? '已停用' : ot.role === 'viewer' ? '只读' : `${ot.usable_seal_count}章`}
                                </span>
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      {(isSealManager || isOwner) && (
                        <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
                          {hasMultiManagedTenants && !isSelf ? (
                            <button
                              type="button"
                              onClick={() => setCrossAuthMember(m)}
                              className="flex-1 h-8 inline-flex items-center justify-center gap-1 rounded-lg bg-blue-600 text-white font-medium"
                            >
                              <KeyRound className="w-3.5 h-3.5" />
                              多企业授权
                            </button>
                          ) : isSealManager && m.role === 'operator' ? (
                            <button
                              type="button"
                              onClick={() => openMemberAuthModal(m)}
                              className="flex-1 h-8 inline-flex items-center justify-center gap-1 rounded-lg bg-blue-600 text-white font-medium"
                            >
                              <KeyRound className="w-3.5 h-3.5" />
                              配置公章授权
                            </button>
                          ) : null}
                          {isOwner && !isSelf && (
                            <>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleToggleMemberStatus(m, m.status !== 'active')}
                                className="h-8 px-3 rounded-lg border border-slate-200 text-slate-700 font-medium"
                              >
                                {m.status === 'active' ? '停用' : '恢复'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setRemoveTarget(m)}
                                className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200 text-red-500"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 子页签 3：公章授权管理 */}
          {subTab === 'permissions' && (
            <div className="space-y-4">
              <div className="rounded-2xl bg-blue-50/70 border border-blue-200/70 px-4 py-3 text-xs text-blue-900 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-start gap-2">
                  <ShieldCheck className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                  <div>
                    <strong>严格最小权限策略已生效：</strong>
                    <span>
                      本企业共有 {managersCount} 位管理员默认可用全部启用印章；{operators.length} 位用印经办人必须获得显式授权，方可在盖章工作台调用对应公章。
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onGoSeals}
                  className="text-blue-700 hover:underline font-semibold shrink-0 self-end sm:self-auto"
                >
                  前往电子章库 →
                </button>
              </div>

              {seals.length === 0 ? (
                <div className="bg-white border border-slate-200/90 rounded-2xl py-14 text-center space-y-2.5 text-xs">
                  <div className="text-slate-500">当前企业尚未入库任何电子章</div>
                  <button
                    type="button"
                    onClick={onGoSeals}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold"
                  >
                    <Shield className="w-3.5 h-3.5" />
                    立即新增电子章
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  {seals.map(seal => {
                    const grantedMembers = operators.filter(op =>
                      op.authorized_seals.some(g => g.seal_id === seal.id)
                    );
                    const isActive = seal.status === 'active';
                    return (
                      <div
                        key={seal.id}
                        className="bg-white border border-slate-200/90 rounded-2xl p-4 shadow-sm shadow-slate-900/[0.02] flex flex-col justify-between gap-3 text-xs"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-12 h-12 rounded-xl border border-slate-200/80 checkerboard flex items-center justify-center p-1.5 shrink-0">
                              <img
                                src={api.sealImageUrl(seal.id, false)}
                                alt={seal.name}
                                className={`max-w-full max-h-full object-contain ${isActive ? '' : 'opacity-50 grayscale'}`}
                              />
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="font-semibold text-sm text-slate-900 truncate">{seal.name}</span>
                                <span
                                  className={`px-1.5 py-0.2 rounded text-[10px] font-medium ${
                                    isActive ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'
                                  }`}
                                >
                                  {isActive ? '启用中' : '已冻结'}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-400 truncate mt-0.5">{seal.entity_name}</div>
                            </div>
                          </div>

                          {isSealManager && (
                            <button
                              type="button"
                              onClick={() => setAuthSeal(seal)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-medium shrink-0 transition"
                            >
                              <KeyRound className="w-3 h-3" />
                              管理授权
                            </button>
                          )}
                        </div>

                        <div className="pt-2.5 border-t border-slate-100 space-y-1.5">
                          <div className="flex items-center justify-between text-[11px] text-slate-500">
                            <span>已授权用印经办人</span>
                            <span className="font-mono">{seal.authorized_member_count} 位有效</span>
                          </div>
                          {grantedMembers.length === 0 ? (
                            <div className="text-[11px] text-slate-400 bg-slate-50 rounded-lg px-2.5 py-2">
                              仅企业管理员 / 印章管理员可用，未向普通经办人开放
                            </div>
                          ) : (
                            <div className="flex flex-wrap gap-1.5">
                              {grantedMembers.map(op => {
                                const grant = op.authorized_seals.find(g => g.seal_id === seal.id);
                                return (
                                  <span
                                    key={op.member_id}
                                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] ${
                                      grant?.is_expired
                                        ? 'bg-red-50 border-red-200 text-red-700'
                                        : 'bg-slate-50 border-slate-200 text-slate-700'
                                    }`}
                                  >
                                    <span className="font-medium">{op.display_name}</span>
                                    {grant?.expires_at ? (
                                      <span className="text-[10px] font-mono text-slate-400">
                                        {grant.is_expired ? '已过期' : `至 ${isoToDateInput(grant.expires_at)}`}
                                      </span>
                                    ) : (
                                      <span className="text-[10px] text-emerald-600">长期</span>
                                    )}
                                  </span>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* 弹窗 1：新建企业空间 */}
      <ModalPortal open={showCreateWs} onClose={() => !creatingWs && setShowCreateWs(false)} closeDisabled={creatingWs}>
        <div className="animate-modal bg-white rounded-2xl max-w-lg w-full max-h-[90dvh] flex flex-col shadow-2xl border border-slate-200/90 overflow-hidden my-auto">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
                <Building2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-semibold text-sm sm:text-base text-slate-900">创建新企业工作空间</h3>
                <p className="text-[11px] text-slate-500">独立租户数据隔离，创建后您将成为该企业的管理员</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => !creatingWs && setShowCreateWs(false)}
              className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <form id="create-ws-form" onSubmit={handleCreateWorkspace} className="flex-1 overflow-y-auto p-5 space-y-3 text-xs">
            <div>
              <label className="block font-medium text-slate-700 mb-1">
                企业全称 <span className="text-red-500">*</span>
              </label>
              <input
                required
                minLength={2}
                value={wsName}
                onChange={e => setWsName(e.target.value)}
                placeholder="例如：深圳星河数字科技有限公司"
                className={inputClass}
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-700 mb-1">统一社会信用代码（可选）</label>
                <input
                  value={wsCreditCode}
                  onChange={e => setWsCreditCode(e.target.value)}
                  placeholder="91440300..."
                  className={`${inputClass} font-mono uppercase`}
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">法定代表人（可选）</label>
                <input
                  value={wsLegalRep}
                  onChange={e => setWsLegalRep(e.target.value)}
                  placeholder="法人姓名"
                  className={inputClass}
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-700 mb-1">联系电话（可选）</label>
                <input
                  value={wsPhone}
                  onChange={e => setWsPhone(e.target.value)}
                  placeholder="企业电话或手机号"
                  className={inputClass}
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">办公地址（可选）</label>
                <input
                  value={wsAddress}
                  onChange={e => setWsAddress(e.target.value)}
                  placeholder="企业地址"
                  className={inputClass}
                />
              </div>
            </div>
            {wsError && (
              <div className="flex items-start gap-2 px-3 py-2 rounded-lg bg-red-50 text-red-700 border border-red-200">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{wsError}</span>
              </div>
            )}
          </form>

          <div className="px-5 py-3.5 bg-slate-50/80 border-t border-slate-100 flex justify-end gap-2">
            <button
              type="button"
              disabled={creatingWs}
              onClick={() => setShowCreateWs(false)}
              className="px-3.5 py-2 sm:py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-medium"
            >
              取消
            </button>
            <button
              type="submit"
              form="create-ws-form"
              disabled={creatingWs}
              className="inline-flex items-center gap-1.5 px-4 py-2 sm:py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-50"
            >
              {creatingWs && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              创建并进入空间
            </button>
          </div>
        </div>
      </ModalPortal>

      {/* 弹窗 2：添加 / 邀请成员 */}
      <ModalPortal open={showAddMember} onClose={() => !addingMember && setShowAddMember(false)} closeDisabled={addingMember}>
        <div className="animate-modal bg-white rounded-2xl max-w-lg w-full max-h-[90dvh] flex flex-col shadow-2xl border border-slate-200/90 overflow-hidden my-auto">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between shrink-0">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
                <UserPlus className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-semibold text-sm sm:text-base text-slate-900">添加 / 邀请企业成员</h3>
                <p className="text-[11px] text-slate-500">已注册邮箱自动关联入企，未注册邮箱将直接创建可登录账号</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => !addingMember && setShowAddMember(false)}
              className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <form id="add-member-form" onSubmit={handleAddMember} className="flex-1 overflow-y-auto thin-scrollbar p-5 space-y-3.5 text-xs">
            {/* 从我管理的其他企业一键引入已有子账号 */}
            {(loadingCandidates || candidates.length > 0) && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-slate-700 inline-flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5 text-blue-600" />
                    从我管理的其他企业快速引入子账号
                  </span>
                  {selectedCandidate && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedCandidate(null);
                        setAddEmail('');
                      }}
                      className="text-[11px] text-blue-600 hover:underline"
                    >
                      改用手动输入
                    </button>
                  )}
                </div>

                {loadingCandidates ? (
                  <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-slate-50 text-slate-500 text-[11px]">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
                    <span>正在加载您其他企业的已有成员...</span>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-1.5 max-h-36 overflow-y-auto thin-scrollbar pr-0.5">
                    {candidates.map(c => {
                      const picked = selectedCandidate?.user_id === c.user_id;
                      return (
                        <button
                          key={c.user_id}
                          type="button"
                          onClick={() => {
                            if (picked) {
                              setSelectedCandidate(null);
                              setAddEmail('');
                            } else {
                              setSelectedCandidate(c);
                              setAddEmail(c.email);
                              setAddDisplayName('');
                              setAddPassword('');
                              setAddPhone('');
                              setAddError('');
                            }
                          }}
                          className={`px-3 py-2 rounded-xl border text-left flex items-center justify-between gap-2 transition ${
                            picked
                              ? 'border-blue-400 bg-blue-50/70 text-blue-900'
                              : 'border-slate-200 bg-white hover:border-blue-300 text-slate-700'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="font-semibold text-slate-900 truncate">{c.display_name}</span>
                              <span className="text-[11px] text-slate-400 font-mono truncate">{c.email}</span>
                            </div>
                            <div className="text-[10px] text-slate-500 truncate mt-0.5">
                              已归属：{c.other_tenants.join('、')}
                            </div>
                          </div>
                          <span
                            className={`w-4 h-4 rounded-full flex items-center justify-center border shrink-0 ${
                              picked ? 'bg-blue-600 border-blue-600 text-white' : 'border-slate-300'
                            }`}
                          >
                            {picked && <Check className="w-3 h-3" />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {selectedCandidate ? (
              <div className="space-y-3">
                <div className="rounded-xl bg-blue-50/70 border border-blue-200/80 px-3.5 py-2.5 text-blue-900 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold truncate">
                      复用已有子账号：{selectedCandidate.display_name}（<span className="font-mono">{selectedCandidate.email}</span>）
                    </div>
                    <div className="text-[11px] text-blue-700/80 mt-0.5">
                      将沿用原登录邮箱与密码，加入后该子账号登录后可在多家企业间自由切换。
                    </div>
                  </div>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    在本企业的角色 <span className="text-red-500">*</span>
                  </label>
                  <select
                    value={addRole}
                    onChange={e => setAddRole(e.target.value as TenantRole)}
                    className={inputClass}
                  >
                    {ROLE_OPTIONS.map(opt => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      成员邮箱 <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="email"
                      required
                      value={addEmail}
                      onChange={e => setAddEmail(e.target.value)}
                      placeholder="colleague@company.com"
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      企业角色 <span className="text-red-500">*</span>
                    </label>
                    <select
                      value={addRole}
                      onChange={e => setAddRole(e.target.value as TenantRole)}
                      className={inputClass}
                    >
                      {ROLE_OPTIONS.map(opt => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </>
            )}

            <div className="px-3 py-2 rounded-lg bg-slate-50 border border-slate-200/80 text-[11px] text-slate-600">
              {ROLE_OPTIONS.find(r => r.value === addRole)?.desc}
            </div>

            {!selectedCandidate && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">成员姓名（新账号必填）</label>
                    <input
                      value={addDisplayName}
                      onChange={e => setAddDisplayName(e.target.value)}
                      placeholder="已注册子账号留空即可"
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">初始密码（新账号至少 6 位）</label>
                    <input
                      type="password"
                      value={addPassword}
                      onChange={e => setAddPassword(e.target.value)}
                      placeholder="已注册子账号留空即可"
                      className={inputClass}
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">联系电话（可选）</label>
                  <input
                    value={addPhone}
                    onChange={e => setAddPhone(e.target.value)}
                    placeholder="手机号"
                    className={inputClass}
                  />
                  <p className="text-[11px] text-slate-400 mt-1">
                    若填写的邮箱已在系统中注册（含其他企业的子账号），姓名与密码留空即可直接加入本企业并保留原登录密码。
                  </p>
                </div>
              </>
            )}

            {/* 若为经办人且存在启用印章，可直接一步授权 */}
            {addRole === 'operator' && activeSeals.length > 0 && (
              <div className="space-y-2 pt-1">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-slate-700">初始公章使用授权（可选）</span>
                  <span className="text-[11px] text-slate-400">后续可随时修改</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {activeSeals.map(seal => {
                    const checked = addSealIds.includes(seal.id);
                    return (
                      <button
                        key={seal.id}
                        type="button"
                        onClick={() =>
                          setAddSealIds(prev =>
                            prev.includes(seal.id) ? prev.filter(id => id !== seal.id) : [...prev, seal.id]
                          )
                        }
                        className={`px-3 py-2 rounded-xl border text-left flex items-center gap-2 transition ${
                          checked ? 'border-blue-400 bg-blue-50/60 text-blue-800' : 'border-slate-200 bg-white text-slate-700'
                        }`}
                      >
                        <span
                          className={`w-4 h-4 rounded flex items-center justify-center border shrink-0 ${
                            checked ? 'bg-blue-600 border-blue-600 text-white' : 'border-slate-300'
                          }`}
                        >
                          {checked && <Check className="w-3 h-3" />}
                        </span>
                        <span className="truncate font-medium">{seal.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {addError && (
              <div className="flex items-start gap-2 px-3 py-2.5 rounded-lg bg-red-50 text-red-700 border border-red-200">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{addError}</span>
              </div>
            )}
          </form>

          <div className="px-5 py-3.5 bg-slate-50/80 border-t border-slate-100 flex justify-end gap-2 shrink-0 pb-safe">
            <button
              type="button"
              disabled={addingMember}
              onClick={() => setShowAddMember(false)}
              className="px-3.5 py-2 sm:py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-medium"
            >
              取消
            </button>
            <button
              type="submit"
              form="add-member-form"
              disabled={addingMember}
              className="inline-flex items-center gap-1.5 px-4 py-2 sm:py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-50"
            >
              {addingMember && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              确认添加成员
            </button>
          </div>
        </div>
      </ModalPortal>

      {/* 弹窗 3：按成员配置可用公章 */}
      <ModalPortal open={Boolean(authMember)} onClose={() => !savingMemberAuth && setAuthMember(null)} closeDisabled={savingMemberAuth}>
        {authMember && (
          <div className="animate-modal bg-white rounded-2xl max-w-lg w-full max-h-[88dvh] flex flex-col shadow-2xl border border-slate-200/90 overflow-hidden my-auto">
            <div className="px-5 py-4 border-b border-slate-100 flex items-start justify-between gap-3 shrink-0">
              <div>
                <h3 className="font-semibold text-sm sm:text-base text-slate-900">
                  配置公章授权 · {authMember.display_name}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5 font-mono">{authMember.email}</p>
              </div>
              <button
                type="button"
                onClick={() => !savingMemberAuth && setAuthMember(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto thin-scrollbar p-5 space-y-2.5 text-xs">
              {seals.length === 0 ? (
                <div className="py-10 text-center text-slate-500">当前企业还没有电子章，请先前往电子章库入库。</div>
              ) : (
                seals.map(seal => {
                  const checked = seal.id in memberSealMap;
                  return (
                    <div
                      key={seal.id}
                      className={`rounded-xl border p-3 transition ${
                        checked ? 'border-blue-300 bg-blue-50/40' : 'border-slate-200/90 bg-white'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2.5">
                        <button
                          type="button"
                          onClick={() =>
                            setMemberSealMap(prev => {
                              const next = { ...prev };
                              if (seal.id in next) delete next[seal.id];
                              else next[seal.id] = '';
                              return next;
                            })
                          }
                          className="flex items-center gap-2.5 min-w-0 flex-1 text-left"
                        >
                          <span
                            className={`w-4 h-4 rounded flex items-center justify-center border shrink-0 ${
                              checked ? 'bg-blue-600 border-blue-600 text-white' : 'border-slate-300 bg-white'
                            }`}
                          >
                            {checked && <Check className="w-3 h-3" />}
                          </span>
                          <div className="w-8 h-8 rounded-lg border border-slate-200 checkerboard flex items-center justify-center p-1 shrink-0">
                            <img src={api.sealImageUrl(seal.id, false)} alt={seal.name} className="max-w-full max-h-full object-contain" />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="font-semibold text-slate-900 truncate">{seal.name}</span>
                              {seal.status !== 'active' && (
                                <span className="px-1.5 py-0.2 rounded bg-slate-200 text-slate-600 text-[10px]">
                                  已冻结
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-400 truncate">{seal.entity_name}</div>
                          </div>
                        </button>

                        {checked && (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <Calendar className="w-3.5 h-3.5 text-slate-400 hidden sm:block" />
                            <input
                              type="date"
                              value={memberSealMap[seal.id] || ''}
                              onChange={e => setMemberSealMap(prev => ({ ...prev, [seal.id]: e.target.value }))}
                              title="留空表示长期有效"
                              className="px-2 py-1 rounded-lg border border-slate-200 bg-white text-[11px] font-mono text-slate-700"
                            />
                            {!memberSealMap[seal.id] && (
                              <span className="text-[10px] text-emerald-600 font-medium whitespace-nowrap">长期</span>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}

              {memberAuthError && (
                <div className="flex items-start gap-2 px-3 py-2 rounded-lg bg-red-50 text-red-700 border border-red-200">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{memberAuthError}</span>
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 bg-slate-50/80 border-t border-slate-100 flex justify-end gap-2 shrink-0 pb-safe">
              <button
                type="button"
                disabled={savingMemberAuth}
                onClick={() => setAuthMember(null)}
                className="px-3.5 py-2 sm:py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-medium"
              >
                取消
              </button>
              <button
                type="button"
                disabled={savingMemberAuth}
                onClick={handleSaveMemberAuth}
                className="inline-flex items-center gap-1.5 px-4 py-2 sm:py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-50"
              >
                {savingMemberAuth && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                保存成员授权
              </button>
            </div>
          </div>
        )}
      </ModalPortal>

      {/* 弹窗 4：按公章配置成员授权 */}
      <SealAuthModal
        open={Boolean(authSeal)}
        seal={authSeal}
        members={members}
        onClose={() => setAuthSeal(null)}
        onSaved={async () => {
          await Promise.all([loadEnterpriseData(), onRefreshWorkspace()]);
        }}
        onGoAddMember={() => {
          setSubTab('members');
          if (isOwner) openAddMemberModal();
        }}
      />

      {/* 弹窗 5：多企业归属与公章一站式授权 */}
      <CrossTenantAuthModal
        open={Boolean(crossAuthMember)}
        member={crossAuthMember}
        onClose={() => setCrossAuthMember(null)}
        onSaved={async () => {
          await Promise.all([loadEnterpriseData(), onRefreshWorkspace()]);
        }}
      />

      {/* 移出成员确认框 */}
      <ConfirmDialog
        open={Boolean(removeTarget)}
        title="确认移出该企业成员？"
        description={
          removeTarget
            ? `将「${removeTarget.display_name}」（${removeTarget.email}）移出当前企业，同时撤销其在本企业的所有公章使用授权（不影响其个人账号与其他企业空间）。`
            : ''
        }
        confirmLabel="确认移出"
        danger
        loading={removing}
        onConfirm={confirmRemoveMember}
        onCancel={() => !removing && setRemoveTarget(null)}
      />
    </div>
  );
};
