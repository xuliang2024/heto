import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FileCheck2,
  KeyRound,
  Lock,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import type { TabKey } from '../WorkspaceLayout';
import type { SandboxPreset } from './HeroStampSandbox';

interface ArchitectureShowcaseProps {
  activeArchTab: 0 | 1 | 2;
  onChangeArchTab: (tab: 0 | 1 | 2) => void;
  onApplySandboxPreset: (preset: SandboxPreset) => void;
  onEnterConsole: (tab?: TabKey) => void;
}

const ARCH_TABS = [
  { id: 0 as const, num: '01', label: '多租户 RLS 硬隔离' },
  { id: 1 as const, num: '02', label: '印章加密与智能抠图' },
  { id: 2 as const, num: '03', label: '双模式签发与不可变存证' },
];

const TENANTS = [
  { id: 'tenant_alpha', name: '星云智联科技有限公司', code: 'RLS #01 · 独立密钥' },
  { id: 'tenant_beta', name: '明远数科信息技术有限公司', code: 'RLS #02 · 独立密钥' },
  { id: 'tenant_gamma', name: '华东云启子公司', code: 'RLS #03 · 独立密钥' },
];

interface CapabilityCard {
  id: string;
  title: string;
  subtitle: string;
  footer: string;
  consoleTab: TabKey;
  preset?: SandboxPreset;
  illustration: (active: boolean) => React.ReactNode;
}

const WORKSPACE_CAPABILITIES: CapabilityCard[] = [
  {
    id: 'studio',
    title: '可视化盖章工作台',
    subtitle: 'PDF.js 自由拖拽 · 旋转 · 跨页骑缝',
    footer: '点击联动沙盒预览',
    consoleTab: 'studio',
    preset: { seal: 'contract', ruleSnap: true, seamEnabled: true, naturalTilt: true, outputMode: 'vector_overlay' },
    illustration: active => (
      <svg viewBox="0 0 220 76" className="w-full h-[74px]" aria-hidden>
        <rect x="26" y="8" width="128" height="60" rx="6" fill={active ? '#eff6ff' : '#f8fafc'} stroke={active ? '#93c5fd' : '#e2e8f0'} />
        <line x1="40" y1="22" x2="112" y2="22" stroke="#cbd5e1" strokeWidth="3" strokeLinecap="round" />
        <line x1="40" y1="32" x2="96" y2="32" stroke="#e2e8f0" strokeWidth="2.5" strokeLinecap="round" />
        <line x1="40" y1="44" x2="78" y2="44" stroke="#cbd5e1" strokeWidth="2.5" strokeLinecap="round" />
        <circle cx="118" cy="46" r="15" fill="none" stroke={active ? '#dc2626' : '#94a3b8'} strokeWidth="2.2" />
        <circle cx="118" cy="46" r="11" fill="none" stroke={active ? '#dc2626' : '#cbd5e1'} strokeWidth="0.9" strokeDasharray="2 2" />
        <path d="M118 39 L120 44 L125 44 L121 47 L122.5 52 L118 49 L113.5 52 L115 47 L111 44 L116 44 Z" fill={active ? '#dc2626' : '#94a3b8'} />
        <rect x="164" y="14" width="30" height="48" rx="4" fill="#ffffff" stroke={active ? '#bfdbfe' : '#e2e8f0'} />
        <path d="M164 28 A10 10 0 0 1 164 48" fill="none" stroke={active ? '#dc2626' : '#94a3b8'} strokeWidth="2.5" />
        <text x="179" y="41" textAnchor="middle" fontSize="8" fontFamily="ui-monospace, monospace" fill="#64748b">骑缝</text>
      </svg>
    ),
  },
  {
    id: 'contracts',
    title: 'Word 转档与三阶段链',
    subtitle: '策略模式转 PDF · 原件 / 定版 / 成品',
    footer: '完整版本防丢留存',
    consoleTab: 'contracts',
    preset: { contractIdx: 1, ruleSnap: true, seamEnabled: false, outputMode: 'vector_overlay' },
    illustration: active => (
      <svg viewBox="0 0 220 76" className="w-full h-[74px]" aria-hidden>
        {[
          { x: 14, label: 'DOCX', sub: '原件' },
          { x: 84, label: 'PDF', sub: '定版' },
          { x: 154, label: 'SIGNED', sub: '成品' },
        ].map((node, i) => (
          <g key={node.label}>
            <rect
              x={node.x}
              y="18"
              width="52"
              height="40"
              rx="7"
              fill={i === 2 && active ? '#eff6ff' : '#f8fafc'}
              stroke={i === 2 && active ? '#3b82f6' : '#cbd5e1'}
              strokeWidth={i === 2 && active ? '1.5' : '1'}
            />
            <text x={node.x + 26} y="36" textAnchor="middle" fontSize="9.5" fontWeight="700" fontFamily="ui-monospace, monospace" fill={i === 2 && active ? '#1d4ed8' : '#334155'}>
              {node.label}
            </text>
            <text x={node.x + 26} y="49" textAnchor="middle" fontSize="8" fill="#64748b">
              {node.sub}
            </text>
            {i < 2 && (
              <path
                d={`M ${node.x + 54} 38 L ${node.x + 68} 38`}
                stroke={active ? '#3b82f6' : '#94a3b8'}
                strokeWidth="1.5"
                strokeDasharray="3 2"
              />
            )}
          </g>
        ))}
      </svg>
    ),
  },
  {
    id: 'seals',
    title: '实拍抠图与加密章库',
    subtitle: '红/蓝自动去底 · 国标尺寸 · 防盗水印',
    footer: 'HKDF + AES-256 加密',
    consoleTab: 'seals',
    preset: { seal: 'finance', ruleSnap: true, seamEnabled: false, naturalTilt: false },
    illustration: active => (
      <svg viewBox="0 0 220 76" className="w-full h-[74px]" aria-hidden>
        <rect x="22" y="14" width="68" height="48" rx="6" fill="#e2e8f0" stroke="#cbd5e1" />
        <ellipse cx="56" cy="38" rx="22" ry="14" fill="none" stroke="#94a3b8" strokeWidth="2" />
        <path d="M98 38 L120 38" stroke={active ? '#2563eb' : '#94a3b8'} strokeWidth="1.8" strokeDasharray="3 2" />
        <rect x="128" y="14" width="68" height="48" rx="6" fill="#ffffff" stroke={active ? '#60a5fa' : '#cbd5e1'} />
        <ellipse cx="162" cy="38" rx="22" ry="14" fill="none" stroke={active ? '#dc2626' : '#64748b'} strokeWidth="2.2" />
        <text x="162" y="41" textAnchor="middle" fontSize="7.5" fontWeight="700" fill={active ? '#dc2626' : '#64748b'}>45×30mm</text>
      </svg>
    ),
  },
  {
    id: 'audit',
    title: '不可变用印审计',
    subtitle: 'SHA-256 指纹 · 触发器防篡改 · 追溯',
    footer: 'Append-only 永久留痕',
    consoleTab: 'audit',
    preset: { seal: 'official', outputMode: 'flattened_image', seamEnabled: true, ruleSnap: true },
    illustration: active => (
      <svg viewBox="0 0 220 76" className="w-full h-[74px]" aria-hidden>
        <rect x="20" y="12" width="180" height="52" rx="8" fill={active ? '#f0fdf4' : '#f8fafc'} stroke={active ? '#86efac' : '#e2e8f0'} />
        <circle cx="42" cy="30" r="4" fill={active ? '#16a34a' : '#94a3b8'} />
        <text x="54" y="33" fontSize="9" fontFamily="ui-monospace, monospace" fill="#334155">SHA256: 9f4e...c81a</text>
        <circle cx="42" cy="48" r="4" fill={active ? '#2563eb' : '#cbd5e1'} />
        <text x="54" y="51" fontSize="8.5" fontFamily="ui-monospace, monospace" fill="#64748b">TRIGGER: NO UPDATE/DEL</text>
      </svg>
    ),
  },
];

const GOVERNANCE_CAPABILITIES: CapabilityCard[] = [
  {
    id: 'roles',
    title: '四级角色权限体系',
    subtitle: '管理员 / 印章官 / 经办人 / 审计员',
    footer: '最小权限原则隔离',
    consoleTab: 'enterprise',
    illustration: active => (
      <svg viewBox="0 0 220 76" className="w-full h-[74px]" aria-hidden>
        {['Owner', 'Admin', 'Oper', 'View'].map((role, idx) => (
          <g key={role}>
            <rect
              x={16 + idx * 49}
              y={46 - (3 - idx) * 8}
              width="40"
              height={22 + (3 - idx) * 8}
              rx="5"
              fill={idx === 0 && active ? '#2563eb' : idx === 1 && active ? '#60a5fa' : '#e2e8f0'}
            />
            <text
              x={36 + idx * 49}
              y="62"
              textAnchor="middle"
              fontSize="7.5"
              fontFamily="ui-monospace, monospace"
              fill={idx <= 1 && active ? '#ffffff' : '#475569'}
            >
              {role}
            </text>
          </g>
        ))}
      </svg>
    ),
  },
  {
    id: 'grant',
    title: '按章细粒度授权',
    subtitle: '单章授人 · 到期失效 · 异常秒冻结',
    footer: '用印越权零可能',
    consoleTab: 'seals',
    illustration: active => (
      <svg viewBox="0 0 220 76" className="w-full h-[74px]" aria-hidden>
        <rect x="20" y="20" width="64" height="36" rx="8" fill="#f8fafc" stroke="#cbd5e1" />
        <text x="52" y="41" textAnchor="middle" fontSize="9" fill="#334155">经办人 A</text>
        <line x1="84" y1="38" x2="136" y2="38" stroke={active ? '#2563eb' : '#94a3b8'} strokeWidth="2" strokeDasharray="4 3" />
        <circle cx="110" cy="38" r="9" fill={active ? '#2563eb' : '#94a3b8'} />
        <path d="M106 38 L109 41 L114 35" fill="none" stroke="#ffffff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        <rect x="136" y="20" width="64" height="36" rx="8" fill={active ? '#eff6ff' : '#f8fafc'} stroke={active ? '#60a5fa' : '#cbd5e1'} />
        <text x="168" y="41" textAnchor="middle" fontSize="9" fill={active ? '#1d4ed8' : '#334155'}>合同章 ✓</text>
      </svg>
    ),
  },
  {
    id: 'cross-tenant',
    title: '单账号跨企业协同',
    subtitle: '多主体集中授章 · 顶部下拉瞬时切换',
    footer: '集团/代账场景利器',
    consoleTab: 'enterprise',
    illustration: active => (
      <svg viewBox="0 0 220 76" className="w-full h-[74px]" aria-hidden>
        <rect x="18" y="24" width="54" height="28" rx="14" fill={active ? '#0f172a' : '#334155'} />
        <text x="45" y="41" textAnchor="middle" fontSize="8.5" fill="#ffffff">1 账号</text>
        {[18, 38, 58].map((y, idx) => (
          <g key={y}>
            <path d={`M72 38 C 96 38, 102 ${y}, 126 ${y}`} fill="none" stroke={active ? '#3b82f6' : '#cbd5e1'} strokeWidth="1.5" />
            <rect x="128" y={y - 9} width="74" height="18" rx="4" fill={idx === 0 && active ? '#eff6ff' : '#f8fafc'} stroke={idx === 0 && active ? '#60a5fa' : '#e2e8f0'} />
            <text x="165" y={y + 3} textAnchor="middle" fontSize="8" fill="#475569">企业空间 #{idx + 1}</text>
          </g>
        ))}
      </svg>
    ),
  },
  {
    id: 'profile',
    title: '企业档案与证照库',
    subtitle: '信用代码 · 对公银行账户 · 证照留存',
    footer: '一键复制开票资料',
    consoleTab: 'enterprise',
    illustration: active => (
      <svg viewBox="0 0 220 76" className="w-full h-[74px]" aria-hidden>
        <rect x="28" y="12" width="164" height="52" rx="8" fill="#ffffff" stroke={active ? '#60a5fa' : '#e2e8f0'} />
        <rect x="40" y="22" width="32" height="32" rx="6" fill={active ? '#eff6ff' : '#f1f5f9'} />
        <rect x="82" y="25" width="78" height="6" rx="3" fill={active ? '#2563eb' : '#94a3b8'} />
        <rect x="82" y="37" width="96" height="5" rx="2.5" fill="#cbd5e1" />
        <rect x="82" y="47" width="60" height="5" rx="2.5" fill="#e2e8f0" />
      </svg>
    ),
  },
];

export const ArchitectureShowcase: React.FC<ArchitectureShowcaseProps> = ({
  activeArchTab,
  onChangeArchTab,
  onApplySandboxPreset,
  onEnterConsole,
}) => {
  // Tab 01 状态：对比 RLS vs 传统 WHERE
  const [rlsMode, setRlsMode] = useState<'rls' | 'legacy'>('rls');

  // Tab 02 状态：实拍去底抠图交互模拟器
  const [threshold, setThreshold] = useState(38);
  const [sealColor, setSealColor] = useState<'red' | 'blue'>('red');

  // Tab 03 状态：正片叠底 vs 栅格化对比
  const [signMode, setSignMode] = useState<'vector' | 'flattened'>('vector');

  // Section 3 状态：能力图谱分组与选中卡
  const [capGroup, setCapGroup] = useState<'workspace' | 'governance'>('workspace');
  const [selectedCapId, setSelectedCapId] = useState<string>('studio');

  // 根据阈值计算实拍背景残留（阈值越高去底越干净，模拟真实提取逻辑）
  const residualNoiseOpacity = Math.max(0, (68 - threshold) / 110);
  const inkCleanliness = Math.min(99, Math.max(62, Math.round(62 + (threshold - 10) * 0.65)));
  const activeSealHex = sealColor === 'red' ? '#DC2626' : '#1D4ED8';

  const currentCards = capGroup === 'workspace' ? WORKSPACE_CAPABILITIES : GOVERNANCE_CAPABILITIES;

  function handleSelectCapCard(card: CapabilityCard) {
    setSelectedCapId(card.id);
    if (card.preset) {
      onApplySandboxPreset({ ...card.preset, nonce: Date.now() });
    }
  }

  return (
    <>
      {/* Section 2: 一图看懂：隔离 · 加密 · 签发 */}
      <section
        id="architecture"
        className="scroll-mt-16 bg-[#F8FAFC] border-y border-slate-200/80 py-14 sm:py-20"
      >
        <div className="max-w-6xl mx-auto px-4 sm:px-6">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-7">
            <div>
              <h2 className="text-2xl sm:text-[28px] font-bold tracking-tight text-slate-900">
                一图看懂：隔离 · 加密 · 签发
              </h2>
              <p className="mt-1.5 text-sm text-slate-500">
                点击切换三组交互图解，直观了解印契云如何从数据库底层到成品文件全链路守护印章安全。
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => onEnterConsole('studio')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white px-3.5 py-2 text-xs font-semibold transition"
              >
                盖章工作台 <ArrowRight className="size-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onEnterConsole('audit')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 px-3.5 py-2 text-xs font-semibold transition"
              >
                用印审计 <ArrowRight className="size-3.5" />
              </button>
            </div>
          </div>

          {/* 外框圆角容器 */}
          <div className="rounded-2xl bg-white border border-slate-200/90 p-3 sm:p-5 shadow-sm space-y-4">
            {/* 3 枚大型分段 Tab */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {ARCH_TABS.map(tab => {
                const active = activeArchTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => onChangeArchTab(tab.id)}
                    className={`flex items-center justify-center gap-2 rounded-xl px-4 py-3 text-xs sm:text-sm font-semibold transition border ${
                      active
                        ? 'bg-[#0F172A] text-white border-[#0F172A] shadow-sm'
                        : 'bg-white text-slate-600 border-slate-200/90 hover:border-slate-300 hover:text-slate-900'
                    }`}
                  >
                    <span className={`font-mono text-xs ${active ? 'text-blue-400' : 'text-slate-400'}`}>
                      {tab.num}
                    </span>
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Tab 内容画布区 */}
            <div className="rounded-xl border border-slate-200/80 bg-white p-4 sm:p-6">
              {/* TAB 01: 多租户 RLS 硬隔离 */}
              {activeArchTab === 0 && (
                <div className="space-y-6">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="inline-flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => setRlsMode('rls')}
                        className={`rounded-lg px-3 py-1.5 text-xs font-semibold border transition ${
                          rlsMode === 'rls'
                            ? 'bg-blue-50 text-blue-700 border-blue-200'
                            : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        印契云：PostgreSQL FORCE RLS 硬隔离
                      </button>
                      <button
                        type="button"
                        onClick={() => setRlsMode('legacy')}
                        className={`rounded-lg px-3 py-1.5 text-xs font-semibold border transition ${
                          rlsMode === 'legacy'
                            ? 'bg-red-50 text-red-700 border-red-200'
                            : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        传统方式：仅应用层 WHERE 过滤
                      </button>
                    </div>
                    <span className="font-mono text-[11px] text-slate-400">
                      {rlsMode === 'rls'
                        ? 'SET LOCAL app.current_tenant_id = :tid'
                        : 'SELECT * FROM seals -- 漏写条件即越权'}
                    </span>
                  </div>

                  {/* 拓扑连线可视化 */}
                  <div className="grid grid-cols-1 lg:grid-cols-[1fr_auto_1fr_auto_1fr] gap-3 items-center py-2">
                    {/* 左：多企业租户 */}
                    <div className="space-y-2.5">
                      {TENANTS.map(t => (
                        <div
                          key={t.id}
                          className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`size-2 rounded-full shrink-0 ${
                                rlsMode === 'rls' ? 'bg-blue-600' : 'bg-red-500'
                              }`}
                            />
                            <span className="text-xs font-semibold text-slate-800 truncate">{t.name}</span>
                          </div>
                          <span className="font-mono text-[10px] text-slate-400 shrink-0">{t.id}</span>
                        </div>
                      ))}
                    </div>

                    {/* 连接流 1 */}
                    <div aria-hidden className="hidden lg:flex flex-col justify-around h-full py-2 gap-6">
                      {[0, 1, 2].map(i => (
                        <svg key={i} width="44" height="10" viewBox="0 0 44 10" className="overflow-visible">
                          <line
                            x1="0"
                            y1="5"
                            x2="38"
                            y2="5"
                            stroke={rlsMode === 'rls' ? '#3B82F6' : '#EF4444'}
                            strokeWidth="1.5"
                            className="animate-dash-flow"
                          />
                          <circle cx="40" cy="5" r="2.5" fill={rlsMode === 'rls' ? '#3B82F6' : '#EF4444'} />
                        </svg>
                      ))}
                    </div>

                    {/* 中：隔离策略通道 */}
                    <div className="space-y-2.5">
                      {rlsMode === 'rls' ? (
                        TENANTS.map(t => (
                          <div
                            key={t.id}
                            className="flex items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2.5 text-xs font-mono text-emerald-700 whitespace-nowrap"
                          >
                            <ShieldCheck className="size-3.5 shrink-0" />
                            <span>{t.code}</span>
                          </div>
                        ))
                      ) : (
                        <div className="rounded-xl border border-red-200 bg-red-50/80 p-4 text-center space-y-1.5">
                          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-700">
                            <AlertTriangle className="size-4" />
                            <span>共享无防护查询通道</span>
                          </div>
                          <p className="text-[11px] text-red-600/90 leading-relaxed">
                            所有租户混用同一数据库会话，只要任意接口遗漏 tenant_id 过滤条件，即可能造成跨企业合同或印章泄露。
                          </p>
                        </div>
                      )}
                    </div>

                    {/* 连接流 2 */}
                    <div aria-hidden className="hidden lg:flex items-center justify-center">
                      <svg width="44" height="110" viewBox="0 0 44 110" fill="none">
                        <path
                          d="M0 18 C 20 18, 22 55, 42 55 M0 55 L 42 55 M0 92 C 20 92, 22 55, 42 55"
                          stroke={rlsMode === 'rls' ? '#10B981' : '#EF4444'}
                          strokeWidth="1.5"
                          className="animate-dash-flow"
                        />
                      </svg>
                    </div>

                    {/* 右：深色数据库与存储内核 */}
                    <div>
                      <div
                        className={`rounded-2xl p-5 text-center border transition ${
                          rlsMode === 'rls'
                            ? 'bg-[#0B1220] border-slate-800 text-white'
                            : 'bg-red-950/90 border-red-800 text-red-50'
                        }`}
                      >
                        <div
                          className={`text-[11px] font-mono font-semibold tracking-wider uppercase ${
                            rlsMode === 'rls' ? 'text-blue-400' : 'text-red-300'
                          }`}
                        >
                          {rlsMode === 'rls' ? 'POSTGRESQL 16 KERNEL' : 'HIGH RISK EXPOSURE'}
                        </div>
                        <div className="mt-1.5 font-mono text-base font-bold">
                          {rlsMode === 'rls' ? 'FORCE ROW LEVEL SECURITY' : 'Shared Table · No RLS'}
                        </div>
                        <div className="mt-2 text-[11px] font-mono text-slate-400">
                          {rlsMode === 'rls'
                            ? '0 Cross-Tenant Leak · HKDF Per-Tenant Key'
                            : '依赖人工代码自律 · 审计风险不可控'}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* 底部 3 栏规格摘要 */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 border-t border-slate-100 pt-4 text-left">
                    <div>
                      <div className="text-xs text-slate-400">数据库隔离引擎</div>
                      <div className="mt-1 font-mono text-sm font-bold text-blue-600">
                        PostgreSQL 16 FORCE RLS
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-400">跨租户越权读写</div>
                      <div className="mt-1 font-mono text-sm font-bold text-emerald-600">
                        0 容忍 · 内核级拦截
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-400">多主体账号体验</div>
                      <div className="mt-1 font-mono text-sm font-bold text-slate-900">
                        单账号多企业无缝切换
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 02: 印章加密与智能抠图 */}
              {activeArchTab === 1 && (
                <div className="space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <SlidersHorizontal className="size-4 text-blue-600" />
                      <span className="text-xs sm:text-sm font-semibold text-slate-800">
                        拖动调节白纸实拍去底阈值
                      </span>
                    </div>
                    <div className="flex items-center gap-3">
                      <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs">
                        <button
                          type="button"
                          onClick={() => setSealColor('red')}
                          className={`px-2.5 py-1 rounded-md font-medium transition ${
                            sealColor === 'red'
                              ? 'bg-white text-red-600 shadow-sm font-semibold'
                              : 'text-slate-500'
                          }`}
                        >
                          红章模式
                        </button>
                        <button
                          type="button"
                          onClick={() => setSealColor('blue')}
                          className={`px-2.5 py-1 rounded-md font-medium transition ${
                            sealColor === 'blue'
                              ? 'bg-white text-blue-600 shadow-sm font-semibold'
                              : 'text-slate-500'
                          }`}
                        >
                          蓝章模式
                        </button>
                      </div>
                      <span className="font-mono text-sm font-bold text-slate-900 tabular-nums w-10 text-right">
                        {threshold}
                      </span>
                    </div>
                  </div>

                  {/* 交互滑块 */}
                  <input
                    type="range"
                    min={10}
                    max={65}
                    value={threshold}
                    onChange={e => setThreshold(Number(e.target.value))}
                    aria-label="实拍去底阈值"
                    className="w-full h-2 rounded-full appearance-none cursor-pointer accent-blue-600 bg-slate-200"
                  />

                  {/* 实拍原图 → 去底透明图对比 */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="rounded-xl border border-slate-200 bg-slate-100/80 p-4 flex items-center gap-4">
                      <div className="relative size-24 rounded-lg bg-[#EAE6DF] border border-slate-300/80 flex items-center justify-center shrink-0 overflow-hidden">
                        {/* 纸张拍照阴影模拟 */}
                        <div className="absolute inset-0 bg-gradient-to-br from-amber-900/10 via-transparent to-slate-900/15" />
                        <svg viewBox="0 0 100 100" className="size-16 relative" aria-hidden>
                          <circle cx="50" cy="50" r="42" fill="none" stroke={activeSealHex} strokeWidth="4" opacity="0.82" />
                          <polygon
                            points="50,27 54,41 69,41 57,49 61,63 50,55 39,63 43,49 31,41 46,41"
                            fill={activeSealHex}
                            opacity="0.82"
                          />
                        </svg>
                      </div>
                      <div className="space-y-1 text-xs">
                        <div className="font-semibold text-slate-800">白纸实拍 / 扫描原图</div>
                        <p className="text-slate-500 leading-relaxed">
                          手机随手拍摄白纸上的红章或蓝章，存在纸纹噪点、偏色与四周留白，无法直接盖在合同上。
                        </p>
                      </div>
                    </div>

                    <div className="rounded-xl border border-blue-200 bg-blue-50/35 p-4 flex items-center gap-4">
                      <div className="relative size-24 rounded-lg checkerboard border border-blue-200/80 flex items-center justify-center shrink-0 overflow-hidden">
                        {/* 随滑块动态淡出的残余背景 */}
                        <div
                          className="absolute inset-0 bg-[#EAE6DF] transition-opacity"
                          style={{ opacity: residualNoiseOpacity }}
                        />
                        <svg viewBox="0 0 100 100" className="size-16 relative" aria-hidden>
                          <circle cx="50" cy="50" r="42" fill="none" stroke={activeSealHex} strokeWidth="4" />
                          <circle cx="50" cy="50" r="37" fill="none" stroke={activeSealHex} strokeWidth="1" opacity="0.6" />
                          <polygon
                            points="50,27 54,41 69,41 57,49 61,63 50,55 39,63 43,49 31,41 46,41"
                            fill={activeSealHex}
                          />
                        </svg>
                      </div>
                      <div className="space-y-1.5 text-xs">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-slate-900">自动去底外接居中</span>
                          <span className="rounded-full bg-emerald-100 text-emerald-700 px-2 py-0.5 font-mono text-[10px] font-semibold">
                            纯度 {inkCleanliness}%
                          </span>
                        </div>
                        <p className="text-slate-600 leading-relaxed">
                          色道分离去底 + 外接框自动裁切居中，锁定国标尺寸（42×42 / 45×30 / 18×18 mm）。
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* 底部信封加密流程条 */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50/80 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 font-mono text-slate-700">
                      <KeyRound className="size-4 text-blue-600 shrink-0" />
                      <span>高清原图 → HKDF(tenant_id) → AES-256-GCM 信封加密落盘</span>
                    </div>
                    <span className="font-mono text-emerald-600 font-semibold shrink-0">
                      列表仅显防盗水印 · 0 明文落盘
                    </span>
                  </div>
                </div>
              )}

              {/* TAB 03: 双模式签发与不可变存证 */}
              {activeArchTab === 2 && (
                <div className="space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="inline-flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => setSignMode('vector')}
                        className={`rounded-lg px-3 py-1.5 text-xs font-semibold border transition ${
                          signMode === 'vector'
                            ? 'bg-blue-50 text-blue-700 border-blue-200'
                            : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        正片叠底模式（/BM /Multiply）
                      </button>
                      <button
                        type="button"
                        onClick={() => setSignMode('flattened')}
                        className={`rounded-lg px-3 py-1.5 text-xs font-semibold border transition ${
                          signMode === 'flattened'
                            ? 'bg-amber-50 text-amber-800 border-amber-200'
                            : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        防篡改栅格化模式（Flattened）
                      </button>
                    </div>
                    <span className="font-mono text-[11px] text-slate-400">
                      {signMode === 'vector'
                        ? '保留正文矢量文字层 · 体积轻量'
                        : '全页光栅化融合 · 杜绝抠章改字'}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
                    {/* 左侧特性评分对比条 */}
                    <div className="lg:col-span-7 rounded-xl border border-slate-200/90 p-4 space-y-3.5">
                      {[
                        {
                          label: '正文文字可复制与全文检索',
                          value: signMode === 'vector' ? 100 : 15,
                          desc: signMode === 'vector' ? '完整保留矢量文本' : '转为防篡改图像层',
                          tone: 'bg-blue-600',
                        },
                        {
                          label: '防抠章 / 防拆分二次编辑强度',
                          value: signMode === 'vector' ? 70 : 100,
                          desc: signMode === 'vector' ? '印泥正片叠底压盖文字' : '像素级永久烧录不可拆分',
                          tone: signMode === 'flattened' ? 'bg-amber-500' : 'bg-blue-500',
                        },
                        {
                          label: '国标毫米级尺寸与骑缝拼合精度',
                          value: 100,
                          desc: '精确换算 PDF pt 物理坐标',
                          tone: 'bg-emerald-500',
                        },
                      ].map(row => (
                        <div key={row.label} className="space-y-1.5">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-medium text-slate-800">{row.label}</span>
                            <span className="font-mono text-[11px] text-slate-500">{row.desc}</span>
                          </div>
                          <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-all duration-300 ${row.tone}`}
                              style={{ width: `${row.value}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* 右侧深色不可变存证回执 */}
                    <div className="lg:col-span-5 rounded-xl bg-[#0B1220] text-slate-100 p-4 border border-slate-800 flex flex-col justify-between space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
                          <Lock className="size-3.5" />
                          不可变审计回执
                        </span>
                        <span className="font-mono text-[10px] rounded bg-white/10 px-2 py-0.5 text-slate-300">
                          APPEND-ONLY
                        </span>
                      </div>
                      <div className="space-y-2 font-mono text-[11px]">
                        <div className="flex justify-between gap-2 text-slate-400">
                          <span>OUTPUT_MODE</span>
                          <span className="text-white">
                            {signMode === 'vector' ? 'vector_overlay' : 'flattened_image'}
                          </span>
                        </div>
                        <div className="flex justify-between gap-2 text-slate-400">
                          <span>SHA-256</span>
                          <span className="text-blue-300 truncate">9f4e2a8c...d197c81a</span>
                        </div>
                        <div className="flex justify-between gap-2 text-slate-400">
                          <span>PG TRIGGER</span>
                          <span className="text-emerald-400">BLOCK UPDATE / DELETE</span>
                        </div>
                        <div className="flex justify-between gap-2 text-slate-400">
                          <span>DOWNLOAD URL</span>
                          <span className="text-amber-300">HMAC 短期预签名</span>
                        </div>
                      </div>
                      <div className="pt-2 border-t border-white/10 flex items-center gap-1.5 text-[11px] text-slate-400">
                        <FileCheck2 className="size-3.5 text-blue-400 shrink-0" />
                        <span>原件 · 定版 PDF · 成品三阶段哈希全留痕</span>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Section 3: 全链路功能能力图谱（类比 GitStar 4x4 曲线图谱） */}
      <section id="features" className="scroll-mt-16 bg-white py-14 sm:py-20">
        <div className="max-w-6xl mx-auto px-4 sm:px-6">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6">
            <div>
              <h2 className="text-2xl sm:text-[28px] font-bold tracking-tight text-slate-900">
                全链路用印与企业治理图谱
              </h2>
              <p className="mt-1.5 text-sm text-slate-500">
                点击「核心工作空间」卡片可实时联动顶部沙盒预览；所有模块均已在控制台完整落地。
              </p>
            </div>
            <button
              type="button"
              onClick={() => onEnterConsole('studio')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 hover:border-slate-300 bg-white hover:bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700 transition self-start sm:self-auto"
            >
              进入控制台体验 <ArrowRight className="size-3.5" />
            </button>
          </div>

          {/* 分组双 Tab */}
          <div className="inline-flex rounded-xl bg-slate-100 p-1 border border-slate-200/70 mb-5 text-xs font-medium">
            <button
              type="button"
              onClick={() => {
                setCapGroup('workspace');
                setSelectedCapId('studio');
              }}
              className={`px-3.5 py-1.5 rounded-lg transition ${
                capGroup === 'workspace'
                  ? 'bg-white text-slate-900 font-semibold shadow-sm'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              核心工作空间 (4)
            </button>
            <button
              type="button"
              onClick={() => {
                setCapGroup('governance');
                setSelectedCapId('roles');
              }}
              className={`px-3.5 py-1.5 rounded-lg transition ${
                capGroup === 'governance'
                  ? 'bg-white text-slate-900 font-semibold shadow-sm'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              企业治理与权限 (4)
            </button>
          </div>

          {/* 4 列精致能力卡片 */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {currentCards.map(card => {
              const active = selectedCapId === card.id;
              return (
                <button
                  key={card.id}
                  type="button"
                  onClick={() => handleSelectCapCard(card)}
                  className={`group text-left rounded-2xl border p-4 transition-all flex flex-col justify-between ${
                    active
                      ? 'border-blue-500 bg-blue-50/25 shadow-[0_0_0_3px_rgba(37,99,235,0.08)]'
                      : 'border-slate-200/90 bg-white hover:border-slate-300 hover:shadow-sm'
                  }`}
                >
                  <div>
                    <div className="text-sm font-bold text-slate-900 group-hover:text-blue-600 transition">
                      {card.title}
                    </div>
                    <div className="mt-1 text-xs text-slate-500 leading-relaxed">{card.subtitle}</div>
                  </div>

                  <div className="my-4">{card.illustration(active)}</div>

                  <div className="flex items-center justify-between text-[11px] pt-2 border-t border-slate-100">
                    <span className={active ? 'text-blue-600 font-medium' : 'text-slate-400'}>
                      {card.footer}
                    </span>
                    <span
                      className={`size-2 rounded-full transition ${
                        active ? 'bg-blue-600' : 'bg-slate-200 group-hover:bg-slate-300'
                      }`}
                    />
                  </div>
                </button>
              );
            })}
          </div>

          {/* 选中项快捷操作提示条 */}
          {capGroup === 'workspace' && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 border border-slate-200/80 px-4 py-2.5 text-xs text-slate-600">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="size-4 text-blue-600 shrink-0" />
                <span>
                  已将「{currentCards.find(c => c.id === selectedCapId)?.title}」配置载入顶部实时沙盒。
                </span>
              </div>
              <div className="flex items-center gap-3">
                <a
                  href="#hero-sandbox"
                  className="font-semibold text-blue-600 hover:text-blue-700 transition"
                >
                  回到顶部查看沙盒 ↑
                </a>
                <span className="text-slate-300">|</span>
                <button
                  type="button"
                  onClick={() =>
                    onEnterConsole(
                      currentCards.find(c => c.id === selectedCapId)?.consoleTab ?? 'studio'
                    )
                  }
                  className="font-semibold text-slate-800 hover:text-blue-600 transition"
                >
                  直达该模块控制台 →
                </button>
              </div>
            </div>
          )}
        </div>
      </section>
    </>
  );
};
