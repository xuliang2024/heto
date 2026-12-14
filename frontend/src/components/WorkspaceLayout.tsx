import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Building2, Check, ChevronDown, CircleHelp, FileText, Globe, History, Loader2, LogOut, Menu,
  PanelLeftClose, PanelLeftOpen, Plus, Settings2, ShieldCheck, Stamp, X, Zap,
} from 'lucide-react';
import type { AuthSession } from '../types/api';
import { Popover } from './ui/Popover';

const NAV_GROUPS = [
  { label: '工作空间', links: [
    { key: 'studio', label: '盖章工作台', icon: Stamp },
    { key: 'contracts', label: '合同台账', icon: FileText },
    { key: 'seals', label: '电子章库', icon: ShieldCheck },
  ] },
  { label: '管理中心', links: [
    { key: 'audit', label: '用印审计', icon: History },
    { key: 'enterprise', label: '企业管理', icon: Building2 },
  ] },
] as const;

export type TabKey = typeof NAV_GROUPS[number]['links'][number]['key'];

export const TAB_KEYS: readonly TabKey[] = NAV_GROUPS.flatMap(group => group.links.map(item => item.key));

export function isTabKey(value: string): value is TabKey {
  return (TAB_KEYS as readonly string[]).includes(value);
}

export function currentTab(): TabKey {
  const hash = window.location.hash.slice(1);
  return isTabKey(hash) ? hash : 'studio';
}

const ROLES: Record<string, string> = {
  owner: '企业管理员', seal_admin: '印章管理员', operator: '用印经办人', viewer: '只读审计员',
};
const PLANS: Record<string, string> = { enterprise: '企业版', pro: '专业版', starter: '标准版' };

interface WorkspaceLayoutProps {
  session: AuthSession;
  tab: TabKey;
  pending: number;
  switchingTenant: boolean;
  onNavigate: (tab: TabKey) => void;
  onSwitch: (tenantId: string) => void;
  onRefreshSession?: () => void;
  onManage: (create: boolean) => void;
  onGoHome?: () => void;
  onLogout: () => void;
  children: ReactNode;
}

function Quota({ session, compact }: { session: AuthSession; compact: boolean }) {
  const { used_stamps: used = 0, monthly_stamps: total = 500 } = session.active_tenant.quota_config ?? {};
  const percent = Math.min(100, (used / Math.max(1, total)) * 100);
  const color = percent >= 90 ? 'bg-red-500' : percent >= 75 ? 'bg-amber-500' : 'bg-blue-600';
  return (
    <div
      className={`relative isolate overflow-hidden rounded-xl bg-[#f2f6ff] text-[13px] text-slate-600 ${compact ? 'p-2' : 'px-4 pt-4 pb-6'}`}
      title={`本月已用印 ${used} 次，额度上限 ${total} 次`}
    >
      <div className="flex items-center gap-1.5">
        <Zap className="size-4 text-blue-600" />
        {!compact && '本月用印'}
      </div>
      {!compact && (
        <>
          <div className="mt-2 tabular-nums text-slate-500">
            <strong className="text-xl text-slate-900">{used}</strong> / {total} 次
          </div>
          <svg className="absolute -z-10 inset-x-0 bottom-0 w-full text-blue-200/70" viewBox="0 0 180 68" fill="none" aria-hidden>
            {Array.from({ length: 12 }, (_, i) => (
              <path key={i} d={`M-2 ${44 + i * 3} C70 ${97 + i * 2} 124 ${62 - i * 5} 182 ${6 + i * 5}`} stroke="currentColor" strokeWidth=".7" />
            ))}
          </svg>
        </>
      )}
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#dce6fa]">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

function formatMembershipSealHint(role: string, count?: number) {
  if (role === 'viewer') return { text: '只读查看', tone: 'text-slate-400' };
  const n = count ?? 0;
  if (role === 'operator') {
    return n > 0
      ? { text: `已授权 ${n} 枚公章`, tone: 'text-blue-600' }
      : { text: '暂未授章', tone: 'text-amber-600' };
  }
  return n > 0
    ? { text: `可用 ${n} 枚公章`, tone: 'text-emerald-600' }
    : { text: '暂无启用公章', tone: 'text-slate-400' };
}

function WorkspaceMenu({
  session,
  switchingTenant,
  onSwitch,
  onRefreshSession,
  onManage,
}: Pick<WorkspaceLayoutProps, 'session' | 'switchingTenant' | 'onSwitch' | 'onRefreshSession' | 'onManage'>) {
  const tenant = session.active_tenant;
  const isOwner = tenant.role === 'owner';
  const multiTenant = session.memberships.length > 1;
  return (
    <Popover
      className="min-w-0"
      panelClassName="left-0 w-[min(340px,calc(100vw-82px))] max-h-[75dvh] overflow-y-auto"
      onOpenChange={open => {
        if (open) onRefreshSession?.();
      }}
      buttonProps={{
        className: 'flex max-w-full items-center gap-2 rounded-lg py-2 text-sm font-medium text-slate-800 hover:text-blue-600',
        title: multiTenant ? `切换企业工作空间（当前可切换 ${session.memberships.length} 家企业）` : '切换企业工作空间',
        disabled: switchingTenant,
      }}
      trigger={<>
        {switchingTenant
          ? <Loader2 className="size-[18px] shrink-0 animate-spin text-blue-600" />
          : <Building2 className="hidden size-[18px] shrink-0 text-slate-500 sm:block" />}
        <span className="truncate">{tenant.tenant_name}</span>
        {multiTenant && (
          <span className="hidden shrink-0 rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 md:inline-block">
            {session.memberships.length} 家企业
          </span>
        )}
        <ChevronDown className="size-4 shrink-0 text-slate-500" />
      </>}
    >
      {close => (
        <>
          <div className="flex items-center justify-between px-3 py-2 text-xs text-slate-500">
            <span>切换企业工作空间</span>
            <span className="font-mono text-[11px] text-slate-400">{session.memberships.length} 家</span>
          </div>
          {session.memberships.map(m => {
            const active = m.tenant_id === tenant.tenant_id;
            const sealHint = formatMembershipSealHint(m.role, m.usable_seal_count);
            return (
              <button
                key={m.tenant_id}
                type="button"
                onClick={() => { close(); onSwitch(m.tenant_id); }}
                className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-left ${active ? 'bg-blue-50 text-blue-700' : 'hover:bg-slate-50'}`}
              >
                <span className="min-w-0">
                  <span className="block break-words font-medium">{m.tenant_name}</span>
                  <span className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-slate-500">
                    <span>{ROLES[m.role] ?? m.role}</span>
                    <span className="text-slate-300">·</span>
                    <span className={sealHint.tone}>{sealHint.text}</span>
                    {!m.profile_completed && m.role === 'owner' && <span className="text-amber-700">· 待补全</span>}
                  </span>
                </span>
                {active && <Check className="size-4 shrink-0" />}
              </button>
            );
          })}
          <div className={`mt-1.5 grid gap-1 border-t border-slate-100 pt-1.5 ${isOwner ? 'grid-cols-2' : 'grid-cols-1'}`}>
            <button type="button" onClick={() => { close(); onManage(false); }} className="flex items-center justify-center gap-1.5 rounded-md py-2 hover:bg-slate-50">
              <Settings2 size={15} /> 企业管理
            </button>
            {isOwner && (
              <button type="button" onClick={() => { close(); onManage(true); }} className="flex items-center justify-center gap-1.5 rounded-md py-2 text-blue-600 hover:bg-blue-50">
                <Plus size={15} /> 新建企业
              </button>
            )}
          </div>
        </>
      )}
    </Popover>
  );
}

export function WorkspaceLayout(props: WorkspaceLayoutProps) {
  const { tab, session, pending, onNavigate, onGoHome, onLogout, children } = props;
  const tenant = session.active_tenant;
  const isStudio = tab === 'studio';
  const [collapsed, setCollapsed] = useState(false);
  const [studioExpanded, setStudioExpanded] = useState(false);
  const compact = isStudio ? !studioExpanded : collapsed;
  const drawer = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 1200px)');
    const onResize = () => { if (desktop.matches) drawer.current?.close(); };
    desktop.addEventListener('change', onResize);
    return () => desktop.removeEventListener('change', onResize);
  }, []);

  function navigate(key: TabKey) {
    drawer.current?.close();
    onNavigate(key);
  }

  function sidebar(small: boolean) {
    return (
      <div className="flex h-full flex-col bg-white">
        <div className={`flex h-16 shrink-0 items-center ${small ? 'justify-center' : 'justify-between px-6'}`}>
          <button type="button" aria-label="印契云首页" onClick={() => navigate('studio')} className="flex items-center gap-2.5">
            <img alt="" src="/brand.svg" className="size-[34px]" />
            {!small && <span className="text-[21px] font-bold tracking-wide text-[#15223d]">印契云</span>}
          </button>
          <button type="button" className="p-1 text-slate-500 min-[1200px]:hidden" aria-label="关闭导航" onClick={() => drawer.current?.close()}><X size={19} /></button>
        </div>
        <div className="flex flex-1 flex-col justify-between overflow-y-auto px-3.5 pb-5 pt-5 thin-scrollbar">
          <nav aria-label="主导航" className="space-y-7">
            {NAV_GROUPS.map(group => (
              <div key={group.label}>
                {!small && <p className="mb-2 px-3 text-xs font-medium text-slate-400">{group.label}</p>}
                <div className="space-y-1.5">
                  {group.links.map(({ key, label, icon: Icon }) => {
                    const active = tab === key;
                    const badge = key === 'contracts' && pending ? pending
                      : key === 'enterprise' && tenant.role === 'owner' && !tenant.profile_completed ? '待补全' : '';
                    return (
                      <button
                        key={key}
                        type="button"
                        title={label}
                        aria-label={label}
                        aria-current={active ? 'page' : undefined}
                        className={`relative flex h-11 w-full items-center gap-3 rounded-lg text-sm transition-colors ${small ? 'justify-center' : 'px-3.5'} ${active ? 'bg-[#eaf1ff] font-semibold text-blue-600' : 'font-medium text-[#475569] hover:bg-slate-50 hover:text-blue-600'}`}
                        onClick={() => navigate(key)}
                      >
                        <Icon size={18} strokeWidth={1.8} className={active ? '' : 'text-[#687991]'} />
                        {!small && label}
                        {badge && (
                          <span className={small ? 'absolute right-1 top-1 size-1.5 rounded-full bg-blue-500' :
                            `ml-auto min-w-5 rounded-md px-1.5 text-[11px] font-semibold leading-5 ${key === 'contracts' ? 'bg-[#dbe7ff] text-blue-600' : 'bg-amber-50 text-amber-700'}`}>
                            {!small && badge}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>
          <div className={`mt-8 ${small ? 'mx-auto' : 'px-1'}`}><Quota session={session} compact={small} /></div>
        </div>
      </div>
    );
  }

  return (
    <div className={`flex min-h-dvh bg-[#f5f7fb] text-slate-900 ${isStudio ? 'h-dvh overflow-hidden' : ''}`}>
      <aside className={`sticky top-0 hidden h-dvh shrink-0 border-r border-[#e6eaf1] min-[1200px]:block ${compact ? 'w-[72px]' : 'w-[216px]'}`}>
        {sidebar(compact)}
      </aside>
      <dialog
        ref={drawer}
        aria-label="工作空间导航"
        className="m-0 h-dvh max-h-none w-64 p-0 backdrop:bg-slate-950/35"
        onClick={event => { if (event.target === event.currentTarget) drawer.current?.close(); }}
      >
        {sidebar(false)}
      </dialog>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-40 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-[#e6eaf1] bg-white px-3 sm:h-16 sm:px-6 xl:px-8">
          <div className="flex min-w-0 items-center gap-3 sm:gap-4">
            <button
              type="button"
              title={compact ? '展开侧栏' : '收起侧栏'}
              onClick={() => isStudio ? setStudioExpanded(!studioExpanded) : setCollapsed(!collapsed)}
              className="hidden text-slate-500 hover:text-blue-600 min-[1200px]:block"
            >
              {compact ? <PanelLeftOpen size={19} /> : <PanelLeftClose size={19} />}
            </button>
            <button type="button" aria-label="打开导航" onClick={() => drawer.current?.showModal()} className="p-1 text-slate-600 min-[1200px]:hidden">
              <Menu size={20} />
            </button>
            <span className="h-4 w-px shrink-0 bg-slate-200" />
            <WorkspaceMenu {...props} />
            <span className="hidden shrink-0 rounded bg-blue-50 px-1.5 py-0.5 text-[11px] font-medium text-blue-600 sm:inline-block">{PLANS[tenant.plan_tier] ?? tenant.plan_tier}</span>
          </div>
          <div className="flex shrink-0 items-center gap-5">
            <Popover
              className="hidden sm:block"
              panelClassName="right-0 w-80 p-4"
              buttonProps={{ className: 'flex items-center gap-1.5 py-2 text-[13px] text-slate-600 hover:text-blue-600' }}
              trigger={<><CircleHelp size={17} /> 使用帮助</>}
            >
              {() => (
                <div className="space-y-3 p-2 leading-relaxed text-slate-600">
                  <h2 className="font-semibold text-slate-900">合同用印流程</h2>
                  <p>在合同台账上传 Word 或 PDF 文件，系统会保留原件并生成定版 PDF。</p>
                  <p>选择待盖章的合同，进入工作台选择有权限的印章，核对位置后签发。</p>
                  <p>点击合同名称查看签署信息、下载各版本文件。在用印审计中可追溯签发记录。</p>
                </div>
              )}
            </Popover>
            <span className="hidden h-5 w-px bg-slate-200 sm:block" />
            <Popover
              panelClassName="right-0 w-52"
              buttonProps={{ 'aria-label': '账号菜单', className: 'flex items-center gap-2.5 text-left' }}
              trigger={<>
                <span className="flex size-9 items-center justify-center rounded-full bg-[#e1ebff] text-sm font-semibold text-blue-700">{session.display_name.slice(0, 1)}</span>
                <span className="hidden max-w-32 sm:block">
                  <span className="block truncate text-sm font-semibold">{session.display_name}</span>
                  <span className="block text-xs text-slate-500">{ROLES[tenant.role] ?? tenant.role}</span>
                </span>
                <ChevronDown size={15} className="hidden text-slate-500 sm:block" />
              </>}
            >
              {close => (<>
                <div className="border-b border-slate-100 px-2.5 py-2">
                  <p className="break-words font-medium">{session.display_name} · {ROLES[tenant.role] ?? tenant.role}</p>
                  <p className="mt-1 break-all text-xs text-slate-500">{session.email}</p>
                </div>
                {onGoHome && (
                  <button
                    type="button"
                    onClick={() => { close(); onGoHome(); }}
                    className="mt-1 flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-slate-700 hover:bg-slate-50 hover:text-blue-600"
                  >
                    <Globe size={15} /> 返回官网首页
                  </button>
                )}
                <button type="button" onClick={() => { close(); onLogout(); }} className="mt-1 flex w-full items-center gap-2 rounded-md px-2.5 py-2 hover:bg-red-50 hover:text-red-600">
                  <LogOut size={15} /> 退出登录
                </button>
              </>)}
            </Popover>
          </div>
        </header>
        {children}
      </div>
    </div>
  );
}
