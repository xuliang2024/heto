import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, ArrowRight, Loader2, X } from 'lucide-react';
import { currentTab, isTabKey, WorkspaceLayout, type TabKey } from './components/WorkspaceLayout';
import { api, getStoredToken, setStoredToken } from './api/client';
import type { AuthSession, ContractItem, SealItem } from './types/api';
import { LandingPage } from './components/landing/LandingPage';
import { LoginView } from './components/LoginView';
import { ToastProvider, useToast } from './components/ui/Feedback';

const StampStudio = lazy(() => import('./components/StampStudio').then(m => ({ default: m.StampStudio })));
const ContractsView = lazy(() => import('./components/ContractsView').then(m => ({ default: m.ContractsView })));
const SealsView = lazy(() => import('./components/SealsView').then(m => ({ default: m.SealsView })));
const AuditView = lazy(() => import('./components/AuditView').then(m => ({ default: m.AuditView })));
const EnterpriseView = lazy(() => import('./components/EnterpriseView').then(m => ({ default: m.EnterpriseView })));

type RouteView = 'landing' | 'console';
type AuthMode = 'login' | 'register';

function resolveLocationRoute(): { view: RouteView; authMode: AuthMode; tab: TabKey | null } {
  const pathname = window.location.pathname.replace(/\/+$/, '') || '/';
  const hash = window.location.hash.slice(1);
  const hashTab = isTabKey(hash) ? hash : null;
  const modeParam = new URLSearchParams(window.location.search).get('mode');

  if (pathname === '/register') {
    return { view: 'console', authMode: 'register', tab: hashTab };
  }
  if (pathname === '/login') {
    return {
      view: 'console',
      authMode: modeParam === 'register' ? 'register' : 'login',
      tab: hashTab,
    };
  }
  if (pathname === '/console' || pathname.startsWith('/console/') || pathname === '/app') {
    return {
      view: 'console',
      authMode: modeParam === 'register' ? 'register' : 'login',
      tab: hashTab,
    };
  }
  // 兼容旧书签直接访问 /#studio /#contracts /#seals /#audit /#enterprise
  if (pathname === '/' && hashTab) {
    return { view: 'console', authMode: 'login', tab: hashTab };
  }
  return { view: 'landing', authMode: 'login', tab: null };
}

function AppShell() {
  const { showToast } = useToast();
  const initialRoute = resolveLocationRoute();
  const [routeView, setRouteView] = useState<RouteView>(initialRoute.view);
  const [loginInitialMode, setLoginInitialMode] = useState<AuthMode>(initialRoute.authMode);
  const [session, setSession] = useState<AuthSession | null>(null);
  const [booting, setBooting] = useState(true);
  const [switchingTenant, setSwitchingTenant] = useState(false);
  const [tab, setActiveTab] = useState<TabKey>(initialRoute.tab ?? currentTab());

  const [contracts, setContracts] = useState<ContractItem[]>([]);
  const [seals, setSeals] = useState<SealItem[]>([]);
  const [activeContractId, setActiveContractId] = useState<string | null>(null);
  const lastSessionSyncRef = useRef(0);

  function setTab(next: TabKey) {
    if (next === 'studio') {
      setActiveContractId(prev => {
        const current = prev ? contracts.find(c => c.id === prev) : null;
        if (current && current.status === 'ready') return prev;
        return contracts.find(c => c.status === 'ready')?.id ?? null;
      });
    }
    if (next === tab && window.location.pathname === '/console' && window.location.hash === `#${next}`) {
      return;
    }
    window.history.pushState(null, '', `/console#${next}`);
    setActiveTab(next);
  }

  const handleOpenStudio = useCallback((contract: ContractItem) => {
    setContracts(prev =>
      prev.some(c => c.id === contract.id)
        ? prev.map(c => (c.id === contract.id ? contract : c))
        : [contract, ...prev]
    );
    setActiveContractId(contract.id);
    if (window.location.pathname !== '/console' || window.location.hash !== '#studio') {
      window.history.pushState(null, '', '/console#studio');
    }
    setActiveTab('studio');
  }, []);

  const handleAdvanceAfterSign = useCallback(
    (signedContractId?: string) => {
      setActiveContractId(prev => {
        const excludeId = signedContractId ?? prev;
        const nextReady = contracts.find(c => c.status === 'ready' && c.id !== excludeId);
        return nextReady?.id ?? null;
      });
    },
    [contracts]
  );

  const handleEnterConsole = useCallback(
    (options?: { tab?: TabKey; authMode?: AuthMode }) => {
      const targetTab = options?.tab ?? tab;
      if (targetTab === 'studio') {
        setActiveContractId(prev => {
          const current = prev ? contracts.find(c => c.id === prev) : null;
          if (current && current.status === 'ready') return prev;
          return contracts.find(c => c.status === 'ready')?.id ?? null;
        });
      }
      if (options?.tab) {
        setActiveTab(options.tab);
      }
      if (session) {
        window.history.pushState(null, '', `/console#${targetTab}`);
      } else {
        const mode = options?.authMode ?? 'login';
        setLoginInitialMode(mode);
        const url = mode === 'register' ? '/register' : `/console${options?.tab ? `#${options.tab}` : ''}`;
        window.history.pushState(null, '', url);
      }
      setRouteView('console');
      window.scrollTo(0, 0);
    },
    [session, tab, contracts]
  );

  const handleGoHome = useCallback(() => {
    window.history.pushState(null, '', '/');
    setRouteView('landing');
    window.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    const syncRoute = () => {
      const resolved = resolveLocationRoute();
      setRouteView(resolved.view);
      setLoginInitialMode(resolved.authMode);
      if (resolved.tab) {
        setActiveTab(resolved.tab);
      }
    };
    window.addEventListener('popstate', syncRoute);
    window.addEventListener('hashchange', syncRoute);
    return () => {
      window.removeEventListener('popstate', syncRoute);
      window.removeEventListener('hashchange', syncRoute);
    };
  }, []);

  useEffect(() => {
    if (routeView === 'console') {
      window.scrollTo(0, 0);
    }
  }, [tab, routeView]);

  const [enterpriseSubTab, setEnterpriseSubTab] = useState<'profile' | 'members' | 'permissions'>('profile');
  const [createWorkspaceSignal, setCreateWorkspaceSignal] = useState(0);
  const [dismissedProfileBannerTenants, setDismissedProfileBannerTenants] = useState<Record<string, boolean>>({});

  const loadWorkspaceData = useCallback(async () => {
    const [cList, sList] = await Promise.all([api.listContracts(), api.listSeals()]);
    setContracts(cList);
    setSeals(sList);
    const firstReadyId = cList.find(c => c.status === 'ready')?.id ?? null;
    setActiveContractId(prev => (prev && cList.some(c => c.id === prev) ? prev : firstReadyId));
  }, []);

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setBooting(false);
      return;
    }
    api
      .me()
      .then(async s => {
        setStoredToken(s.access_token);
        setSession(s);
        lastSessionSyncRef.current = Date.now();
        await loadWorkspaceData();
      })
      .catch(() => setStoredToken(null))
      .finally(() => setBooting(false));
  }, [loadWorkspaceData]);

  async function handleLoginSuccess(s: AuthSession, meta?: { isNewRegistration?: boolean }) {
    setSession(s);
    await loadWorkspaceData();
    const targetTab: TabKey = meta?.isNewRegistration ? 'enterprise' : tab;
    if (meta?.isNewRegistration) {
      setEnterpriseSubTab('profile');
      setActiveTab('enterprise');
      showToast(`已创建企业空间「${s.active_tenant.tenant_name}」，建议先补全企业档案并邀请成员`, 'success', 4800);
    } else {
      showToast(`欢迎回来，已进入「${s.active_tenant.tenant_name}」`, 'success');
    }
    setRouteView('console');
    window.history.replaceState(null, '', `/console#${targetTab}`);
  }

  async function handleSessionChange(next: AuthSession) {
    const tenantChanged = !session || next.active_tenant.tenant_id !== session.active_tenant.tenant_id;
    setStoredToken(next.access_token);
    if (tenantChanged) {
      setContracts([]);
      setSeals([]);
      setActiveContractId(null);
    }
    setSession(next);
    await loadWorkspaceData();
  }

  const handleRefreshSessionSilently = useCallback(async () => {
    if (!session || switchingTenant) return;
    const now = Date.now();
    if (now - lastSessionSyncRef.current < 3000) return;
    lastSessionSyncRef.current = now;
    try {
      const next = await api.me();
      const tenantChanged = next.active_tenant.tenant_id !== session.active_tenant.tenant_id;
      setStoredToken(next.access_token);
      if (tenantChanged) {
        setContracts([]);
        setSeals([]);
        setActiveContractId(null);
      }
      setSession(next);
      if (tenantChanged) {
        await loadWorkspaceData();
        showToast(`原企业空间权限已变更，已自动切换至「${next.active_tenant.tenant_name}」`, 'info');
      }
    } catch {
      // 静默同步失败时不打断当前页面操作
    }
  }, [session, switchingTenant, loadWorkspaceData, showToast]);

  async function handleSwitchTenant(tenantId: string) {
    if (!session || tenantId === session.active_tenant.tenant_id || switchingTenant) {
      return;
    }
    setSwitchingTenant(true);
    try {
      // 先清空旧租户列表再写入新 Token，避免旧租户资源 ID 携带新 Token 触发瞬时 RLS 404
      setContracts([]);
      setSeals([]);
      setActiveContractId(null);
      const next = await api.switchTenant(tenantId);
      setStoredToken(next.access_token);
      setSession(next);
      lastSessionSyncRef.current = Date.now();
      await loadWorkspaceData();
      showToast(`已切换至「${next.active_tenant.tenant_name}」`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '切换企业空间失败', 'error');
    } finally {
      setSwitchingTenant(false);
    }
  }

  function handleLogout() {
    setStoredToken(null);
    setSession(null);
    setContracts([]);
    setSeals([]);
    setActiveContractId(null);
    setLoginInitialMode('login');
    window.history.replaceState(null, '', '/login');
    showToast('已安全退出登录', 'info');
  }

  // 首页展示页首屏秒开：不阻塞在控制台 Token 恢复等待屏上
  if (routeView === 'landing') {
    return <LandingPage session={session} onEnterConsole={handleEnterConsole} />;
  }

  if (booting) {
    return (
      <div className="min-h-[100dvh] flex flex-col items-center justify-center gap-3 bg-slate-50 text-slate-500">
        <img src="/brand.svg" className="size-10" alt="" />
        <div className="flex items-center gap-2 text-xs">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
          <span>正在恢复安全工作空间...</span>
        </div>
      </div>
    );
  }

  if (!session) {
    return (
      <LoginView
        initialMode={loginInitialMode}
        onBackHome={handleGoHome}
        onSuccess={handleLoginSuccess}
      />
    );
  }

  const pendingContracts = contracts.filter(c => c.status === 'ready');
  const stampedCount = contracts.filter(c => c.status === 'stamped').length;
  const activeContract = activeContractId ? contracts.find(c => c.id === activeContractId) ?? null : null;
  const needsProfileCompletion =
    session.active_tenant.role === 'owner' && !session.active_tenant.profile_completed;
  const showProfileBanner =
    needsProfileCompletion &&
    tab !== 'enterprise' &&
    !dismissedProfileBannerTenants[session.active_tenant.tenant_id];

  const isStudioLock = tab === 'studio';

  return (
    <WorkspaceLayout
      tab={tab}
      session={session}
      pending={pendingContracts.length}
      switchingTenant={switchingTenant}
      onNavigate={setTab}
      onSwitch={handleSwitchTenant}
      onRefreshSession={handleRefreshSessionSilently}
      onManage={create => {
        setEnterpriseSubTab('profile');
        setTab('enterprise');
        if (create && session.active_tenant.role === 'owner') setCreateWorkspaceSignal(c => c + 1);
      }}
      onGoHome={handleGoHome}
      onLogout={handleLogout}
    >
      {/* 注册后企业档案待补全轻量引导条 */}
      {showProfileBanner && (
        <div className="bg-amber-50/95 border-b border-amber-200/80 px-3.5 sm:px-6 py-2 shrink-0">
          <div className="max-w-7xl mx-auto flex items-center justify-between gap-2 text-xs text-amber-900">
            <div className="flex items-center gap-2 min-w-0">
              <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
              <span className="truncate">
                企业「{session.active_tenant.tenant_name}」基础档案尚未补全（信用代码、法人、电话），建议完善并配置成员与公章授权。
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setEnterpriseSubTab('profile');
                  setTab('enterprise');
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-semibold transition"
              >
                立即完善
                <ArrowRight className="w-3 h-3" />
              </button>
              <button
                type="button"
                aria-label="暂时忽略"
                onClick={() =>
                  setDismissedProfileBannerTenants(prev => ({
                    ...prev,
                    [session.active_tenant.tenant_id]: true,
                  }))
                }
                className="p-1 rounded text-amber-600 hover:bg-amber-100 transition"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      <main className={`flex-1 flex flex-col min-w-0 ${isStudioLock ? 'min-h-0 overflow-hidden' : ''}`}>
        <Suspense fallback={<Loader2 className="m-auto size-6 animate-spin text-blue-600" aria-label="正在加载工作台" />}>
          {tab === 'studio' && (
            <StampStudio
              key={session.active_tenant.tenant_id}
              contract={activeContract}
              contracts={pendingContracts}
              stampedCount={stampedCount}
              seals={seals}
              userRole={session.active_tenant.role}
              onSelectContract={setActiveContractId}
              onUploadedContract={handleOpenStudio}
              onRefreshWorkspace={loadWorkspaceData}
              onAdvanceAfterSign={handleAdvanceAfterSign}
              onGoContracts={() => setTab('contracts')}
              onGoSeals={() => setTab('seals')}
              onGoAudit={() => setTab('audit')}
              onSignedSuccess={async () => {
                const refreshedMe = await api.me();
                setStoredToken(refreshedMe.access_token);
                setSession(refreshedMe);
                await loadWorkspaceData();
              }}
            />
          )}
          {tab === 'contracts' && (
            <ContractsView
              key={session.active_tenant.tenant_id}
              userRole={session.active_tenant.role}
              onRefresh={loadWorkspaceData}
              onOpenStudio={handleOpenStudio}
            />
          )}
          {tab === 'seals' && (
            <SealsView
              key={session.active_tenant.tenant_id}
              tenantName={session.active_tenant.tenant_name}
              userRole={session.active_tenant.role}
              seals={seals}
              onRefresh={loadWorkspaceData}
              onGoEnterpriseMembers={() => {
                setEnterpriseSubTab('members');
                setTab('enterprise');
              }}
            />
          )}
          {tab === 'audit' && <AuditView key={session.active_tenant.tenant_id} />}
          {tab === 'enterprise' && (
            <EnterpriseView
              key={session.active_tenant.tenant_id}
              session={session}
              seals={seals}
              initialSubTab={enterpriseSubTab}
              openCreateWorkspaceSignal={createWorkspaceSignal}
              onRefreshWorkspace={loadWorkspaceData}
              onSessionChange={handleSessionChange}
              onSwitchTenant={handleSwitchTenant}
              onGoSeals={() => setTab('seals')}
            />
          )}
        </Suspense>
      </main>
    </WorkspaceLayout>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <AppShell />
    </ToastProvider>
  );
}
