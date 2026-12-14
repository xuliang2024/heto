import React, { useEffect, useState } from 'react';
import { AlertCircle, ArrowLeft, ArrowRight, Building2, Check, Loader2, ShieldCheck } from 'lucide-react';
import { api, setStoredToken } from '../api/client';
import type { AuthSession } from '../types/api';

interface Props {
  initialMode?: 'login' | 'register';
  onBackHome?: () => void;
  onSuccess: (session: AuthSession, meta?: { isNewRegistration?: boolean }) => void;
}

const SHOW_DEMO_ACCOUNTS = import.meta.env.DEV;

const DEMO_ACCOUNTS = [
  {
    company: '星云智联科技有限公司',
    person: '林致远',
    tag: '双企业切换',
    email: 'demo@xingyun.example',
    password: '123456',
  },
  {
    company: '明远数科信息技术有限公司',
    person: '陈明远',
    tag: '独立隔离租户',
    email: 'admin@mingyuan.example',
    password: '123456',
  },
];

export const LoginView: React.FC<Props> = ({ initialMode = 'login', onBackHome, onSuccess }) => {
  const [mode, setMode] = useState<'login' | 'register'>(initialMode);
  const [email, setEmail] = useState(SHOW_DEMO_ACCOUNTS ? 'demo@xingyun.example' : '');
  const [password, setPassword] = useState(SHOW_DEMO_ACCOUNTS ? '123456' : '');
  const [displayName, setDisplayName] = useState('');
  const [tenantName, setTenantName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setMode(initialMode);
    setError('');
  }, [initialMode]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const session =
        mode === 'login'
          ? await api.login(email, password)
          : await api.register(email, password, displayName, tenantName);
      setStoredToken(session.access_token);
      onSuccess(session, { isNewRegistration: mode === 'register' });
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败，请稍后重试');
    } finally {
      setLoading(false);
    }
  }

  const inputClass =
    'w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 transition';

  return (
    <div className="min-h-[100dvh] bg-gradient-to-br from-slate-50 via-blue-50/35 to-slate-100 flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-md space-y-3">
        {onBackHome && (
          <div className="flex items-center justify-between px-1">
            <button
              type="button"
              onClick={onBackHome}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 transition"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              返回官网首页
            </button>
            <span className="text-[11px] font-mono text-slate-400">heto.cc · 控制台入口</span>
          </div>
        )}
        <div className="w-full bg-white rounded-2xl border border-slate-200/90 shadow-xl shadow-slate-900/5 p-5 sm:p-7 space-y-5 sm:space-y-6">
        {/* 品牌头 */}
        <div className="flex items-center gap-3.5">
          <img src="/brand.svg" alt="" className="size-11" />
          <div>
            <h1 className="text-lg font-bold text-slate-900 tracking-tight">印契云 SaaS</h1>
            <p className="text-xs text-slate-500 mt-0.5">企业级多租户合同与电子签章工作台</p>
          </div>
        </div>

        {/* 模式切换 */}
        <div className="grid grid-cols-2 bg-slate-100 p-1 rounded-xl text-xs font-medium">
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setError('');
            }}
            className={`py-2 rounded-lg transition-all ${
              mode === 'login' ? 'bg-white text-slate-900 shadow-sm font-semibold' : 'text-slate-500 hover:text-slate-700'
            }`}
          >
            企业账号登录
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('register');
              setError('');
            }}
            className={`py-2 rounded-lg transition-all ${
              mode === 'register' ? 'bg-white text-slate-900 shadow-sm font-semibold' : 'text-slate-500 hover:text-slate-700'
            }`}
          >
            创建新企业空间
          </button>
        </div>

        {/* 登录/注册表单 */}
        <form onSubmit={handleSubmit} className="space-y-3.5 text-sm">
          {mode === 'register' && (
            <>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">企业全称</label>
                <input
                  required
                  value={tenantName}
                  onChange={e => setTenantName(e.target.value)}
                  placeholder="例如：上海星河科技有限公司"
                  className={inputClass}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">管理员姓名</label>
                <input
                  required
                  value={displayName}
                  onChange={e => setDisplayName(e.target.value)}
                  placeholder="例如：张经理"
                  className={inputClass}
                />
              </div>
            </>
          )}
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">企业邮箱</label>
            <input
              type="email"
              required
              value={email}
              onChange={e => setEmail(e.target.value)}
              placeholder="name@company.com"
              className={inputClass}
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">登录密码</label>
            <input
              type="password"
              required
              value={password}
              onChange={e => setPassword(e.target.value)}
              placeholder="请输入密码"
              className={inputClass}
            />
          </div>

          {error && (
            <div className="flex items-start gap-2 p-3 rounded-xl bg-red-50 border border-red-200/80 text-red-700 text-xs">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white font-semibold text-sm inline-flex items-center justify-center gap-2 shadow-sm shadow-blue-600/20 transition disabled:opacity-50"
          >
            {loading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                正在进入工作空间...
              </>
            ) : (
              <>
                {mode === 'login' ? '登录并进入工作台' : '创建企业空间并登录'}
                <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>
        </form>

        {/* 演示账号快捷填入（仅本地开发环境展示） */}
        {SHOW_DEMO_ACCOUNTS && mode === 'login' && (
          <div className="pt-4 border-t border-slate-100 space-y-2.5 text-xs">
            <div className="flex items-center justify-between text-slate-500">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <Building2 className="w-3.5 h-3.5 text-slate-400" />
                演示企业账号（点击一键填充）
              </span>
            </div>
            <div className="grid grid-cols-1 gap-2">
              {DEMO_ACCOUNTS.map(acc => {
                const selected = email === acc.email;
                return (
                  <button
                    key={acc.email}
                    type="button"
                    onClick={() => {
                      setEmail(acc.email);
                      setPassword(acc.password);
                      setError('');
                    }}
                    className={`text-left px-3.5 py-2.5 rounded-xl border transition-all flex items-center justify-between gap-2 ${
                      selected
                        ? 'border-blue-400 bg-blue-50/50 ring-2 ring-blue-500/10'
                        : 'border-slate-200/90 bg-slate-50/70 hover:border-blue-300 hover:bg-white'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-semibold text-slate-800 truncate">{acc.company}</span>
                        <span className="text-slate-400">·</span>
                        <span className="text-slate-600">{acc.person}</span>
                      </div>
                      <div className="flex items-center gap-2 mt-1">
                        <span className="text-slate-500 font-mono text-[11px]">{acc.email}</span>
                        <span className="px-1.5 py-0.5 rounded bg-white border border-slate-200 text-[10px] text-slate-500">
                          {acc.tag}
                        </span>
                      </div>
                    </div>
                    <div
                      className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 transition ${
                        selected ? 'bg-blue-600 text-white' : 'border border-slate-300 bg-white'
                      }`}
                    >
                      {selected && <Check className="w-3 h-3" />}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* 底部安全背书：自适应小屏不溢出 */}
        <div className="pt-1 flex items-center justify-center gap-1.5 text-[11px] text-emerald-700 bg-emerald-50/70 border border-emerald-200/60 rounded-xl px-3 py-2 text-center leading-snug">
          <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
          <span>多租户行级隔离 (RLS) · AES-256-GCM 印章加密保护</span>
        </div>
        </div>
      </div>
    </div>
  );
};
