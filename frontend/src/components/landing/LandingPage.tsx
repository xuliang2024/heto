import React, { useState } from 'react';
import {
  ArrowRight,
  Building2,
  CheckCircle2,
  Menu,
  Minus,
  Plus,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { AuthSession } from '../../types/api';
import type { TabKey } from '../WorkspaceLayout';
import { ModalPortal } from '../ui/Feedback';
import { HeroStampSandbox, type SandboxPreset } from './HeroStampSandbox';
import { ArchitectureShowcase } from './ArchitectureShowcase';

interface LandingPageProps {
  session: AuthSession | null;
  onEnterConsole: (options?: { tab?: TabKey; authMode?: 'login' | 'register' }) => void;
}

interface FaqItem {
  q: string;
  a: string;
}

interface TechGuideItem {
  id: string;
  category: string;
  readTime: string;
  title: string;
  archTab: 0 | 1 | 2;
  summary: string;
  points: string[];
  thumb: React.ReactNode;
}

const NAV_LINKS = [
  { href: '#top', label: '首页' },
  { href: '#architecture', label: '核心架构' },
  { href: '#features', label: '功能图谱' },
  { href: '#workflow', label: '三步上手' },
  { href: '#faq', label: '常见问题' },
];

const HERO_CHIPS = [
  { k: 'RLS', v: '行级隔离' },
  { k: 'AES-256', v: '印章加密' },
  { k: '0 费用', v: '规则预放' },
  { k: '100%', v: '不可变审计' },
];

const CORE_METRICS = [
  { value: 'AES-256', label: 'HKDF 租户独立密钥加密印章', tone: 'text-blue-600' },
  { value: '3 阶段', label: '原件 · 定版 PDF · 成品版本链', tone: 'text-slate-900' },
  { value: '< 30ms', label: 'PyMuPDF 规则预放 · 机密零外发', tone: 'text-slate-900' },
  { value: '100%', label: '数据库触发器 Append-only 审计', tone: 'text-emerald-600' },
];

const FAQ_ITEMS: FaqItem[] = [
  {
    q: '上传的公章高清原图安全吗？会不会被其他企业或员工盗用？',
    a: '系统对每一家企业使用 HKDF 按 tenant_id 派生独立加密密钥，所有印章高清原图均经 AES-256-GCM 信封加密后落盘，磁盘不留明文；后台列表和预览仅下发带防盗水印的低清缩略图，且管理员可按章给经办人授权并设置有效期或随时一键冻结。',
  },
  {
    q: '自动推荐盖章位置会把机密合同发送给第三方 AI 大模型吗？',
    a: '完全不会。印契云的规则预放引擎基于本地 PyMuPDF 从末页倒序扫描签章锚点词（如“甲方（盖章）”“签章处”），几十毫秒内即可给出推荐落章坐标，零 AI 调用费用，合同原文全程不出您部署的服务器。',
  },
  {
    q: '直接上传 Word（.doc / .docx）合同可以盖章吗？原件会被覆盖吗？',
    a: '支持直接上传 Word 与 PDF。系统内置多策略转档适配器（CloudConverter / OnlyOffice / LibreOffice / LocalChrome）自动生成定版 PDF，并完整留存「上传原件 → 定版 PDF → 已盖章成品」三阶段文件及各自 SHA-256 指纹，任何阶段都不会互相覆盖。',
  },
  {
    q: '集团管理员名下有多家子公司，需要反复退出再登录吗？',
    a: '不需要。单一账号可以关联多家企业工作空间，在控制台顶部下拉菜单即可瞬时切换主体；切换时由后端重新签发带租户上下文的令牌，并在 PostgreSQL 16 FORCE RLS 底层严格隔离各企业合同与印章数据。',
  },
  {
    q: '正片叠底模式与防篡改栅格化模式有什么区别，怎么选？',
    a: '「正片叠底模式（/BM /Multiply）」将印章以真实油墨叠印效果融合到 PDF 页面上，同时保留正文矢量文字的可复制与全文检索能力；「防篡改栅格化模式」则将盖章页面渲染合并为防拆分图像层，杜绝他人用工具抠章或二次篡改文字。您可在盖章签发前按合同密级自由切换。',
  },
];

const TECH_GUIDES: TechGuideItem[] = [
  {
    id: 'rls-isolation',
    category: '安全与隔离',
    readTime: '3m',
    title: 'PostgreSQL 16 FORCE RLS 如何从数据库底层杜绝跨租户越权？',
    archTab: 0,
    summary:
      '印契云采用共享实例 + tenant_id + FORCE ROW LEVEL SECURITY 硬隔离架构，即使应用层出现查询疏漏，数据库内核也会拦截未绑定租户上下文的读写。',
    points: [
      '每次认证请求在事务级注入 SET LOCAL app.current_tenant_id，严格绑定当前工作空间。',
      '所有业务表（合同、文件、印章、授权、审计）统一开启 FORCE RLS，确保表所有者策略同样生效。',
      '单账号多企业切换时前端先清空旧租户状态并原子替换租户令牌，杜绝瞬时跨租户串单。',
    ],
    thumb: (
      <svg viewBox="0 0 112 64" className="w-full h-full" aria-hidden>
        <rect width="112" height="64" rx="8" fill="#0B1220" />
        <circle cx="22" cy="18" r="3" fill="#3B82F6" />
        <circle cx="22" cy="32" r="3" fill="#10B981" />
        <circle cx="22" cy="46" r="3" fill="#60A5FA" />
        <path d="M27 18 H64 M27 32 H64 M27 46 H64" stroke="#334155" strokeWidth="1.5" strokeDasharray="3 2" />
        <rect x="66" y="14" width="32" height="36" rx="6" fill="#172554" stroke="#3B82F6" strokeWidth="1.2" />
        <text x="82" y="35" textAnchor="middle" fontSize="9" fontWeight="700" fontFamily="ui-monospace, monospace" fill="#93C5FD">RLS</text>
      </svg>
    ),
  },
  {
    id: 'seal-seam-engine',
    category: '印章与骑缝',
    readTime: '4m',
    title: '白纸实拍红/蓝章去底抠图与国标毫米级骑缝章拼合算法',
    archTab: 1,
    summary:
      '从手机拍摄的白纸印章照片到高精度跨页骑缝章，系统在入库与签发两端完成透明通道分离、国标物理尺寸锁定与多页均分切图。',
    points: [
      '支持红/蓝双色道自适应阈值分离背景与纸纹阴影，并自动计算印章外接框完成居中裁切。',
      '印章物理尺寸按国标锁定（42×42mm 公章/合同章、45×30mm 财务椭圆章、18×18mm 法人名章），换算至 PDF pt 坐标零畸变。',
      '跨页骑缝章自动计算总页数、出血位与起始页，在 PDF.js 画布端即可完成同步预览与拼合校验。',
    ],
    thumb: (
      <svg viewBox="0 0 112 64" className="w-full h-full" aria-hidden>
        <rect width="112" height="64" rx="8" fill="#0B1220" />
        <circle cx="38" cy="32" r="16" fill="none" stroke="#EF4444" strokeWidth="2.4" />
        <circle cx="38" cy="32" r="11" fill="none" stroke="#EF4444" strokeWidth="0.9" strokeOpacity="0.6" />
        <path d="M64 16 V48 M74 16 V48 M84 16 V48 M94 16 V48" stroke="#334155" strokeWidth="1.2" />
        <rect x="64" y="24" width="30" height="16" rx="2" fill="#EF4444" fillOpacity="0.28" stroke="#EF4444" strokeWidth="1" />
      </svg>
    ),
  },
  {
    id: 'immutable-audit',
    category: '合规与存证',
    readTime: '3m',
    title: '三阶段版本链指纹校验与 PostgreSQL 不可变审计存证',
    archTab: 2,
    summary:
      '每一次用印签发都会记录完整操作者、IP、落章坐标、印章 ID 与输出文件 SHA-256，并在数据库触发器层禁止修改和删除。',
    points: [
      '合同上传、转档定版与盖章成品分别独立存储并计算 SHA-256 哈希，一键比对防篡改。',
      '审计日志表挂载 BEFORE UPDATE / DELETE 触发器，强约束 Append-only 只追加不覆写。',
      '所有敏感下载与预览链接均采用 HMAC 短期预签名校验，防止静态 URL 泄露扩散。',
    ],
    thumb: (
      <svg viewBox="0 0 112 64" className="w-full h-full" aria-hidden>
        <rect width="112" height="64" rx="8" fill="#0B1220" />
        <rect x="14" y="15" width="84" height="10" rx="3" fill="#1E293B" />
        <rect x="18" y="18.5" width="48" height="3" rx="1.5" fill="#10B981" />
        <rect x="14" y="29" width="84" height="10" rx="3" fill="#1E293B" />
        <rect x="18" y="32.5" width="62" height="3" rx="1.5" fill="#3B82F6" />
        <rect x="14" y="43" width="84" height="10" rx="3" fill="#1E293B" />
        <rect x="18" y="46.5" width="38" height="3" rx="1.5" fill="#60A5FA" />
      </svg>
    ),
  },
];

export const LandingPage: React.FC<LandingPageProps> = ({ session, onEnterConsole }) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sandboxPreset, setSandboxPreset] = useState<SandboxPreset | null>(null);
  const [activeArchTab, setActiveArchTab] = useState<0 | 1 | 2>(0);
  const [openFaqIndex, setOpenFaqIndex] = useState<number>(0);
  const [activeGuide, setActiveGuide] = useState<TechGuideItem | null>(null);

  const isLoggedIn = Boolean(session);

  function jumpToArchTab(tab: 0 | 1 | 2) {
    setActiveArchTab(tab);
    setActiveGuide(null);
    const el = document.getElementById('architecture');
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  return (
    <div id="top" className="min-h-dvh bg-white text-slate-900 flex flex-col">
      {/* 顶部 Sticky 导航栏（高度 56px，对标 gitstar.cc） */}
      <header className="sticky top-0 z-50 h-14 bg-white/95 backdrop-blur-md border-b border-slate-200/80">
        <div className="max-w-6xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-3">
          {/* 左侧：品牌 + 主导航 */}
          <div className="flex items-center gap-4 min-w-0">
            <a href="#top" className="flex items-center gap-2 shrink-0">
              <img src="/brand.svg" alt="印契云" className="size-7" />
              <span className="text-base font-bold tracking-tight text-slate-950">印契云</span>
            </a>

            <span className="hidden md:block h-4 w-px bg-slate-200 shrink-0" />

            <nav aria-label="官网主导航" className="hidden md:flex items-center gap-1 text-[13px] font-medium">
              {NAV_LINKS.map((item, idx) => (
                <a
                  key={item.href}
                  href={item.href}
                  className={`px-3 py-1.5 rounded-lg transition ${
                    idx === 0
                      ? 'bg-slate-100 text-slate-900 font-semibold'
                      : 'text-slate-600 hover:text-slate-950 hover:bg-slate-50'
                  }`}
                >
                  {item.label}
                </a>
              ))}
            </nav>
          </div>

          {/* 右侧：登录态自适应入口 */}
          <div className="flex items-center gap-2 shrink-0">
            {isLoggedIn && session ? (
              <>
                <span className="hidden lg:inline-flex items-center gap-1.5 rounded-full bg-slate-100 border border-slate-200/80 px-2.5 py-1 text-xs text-slate-600 max-w-[180px]">
                  <Building2 className="size-3.5 text-blue-600 shrink-0" />
                  <span className="truncate">{session.active_tenant.tenant_name}</span>
                </span>
                <button
                  type="button"
                  onClick={() => onEnterConsole({ tab: 'studio' })}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white px-3.5 py-1.5 text-xs sm:text-[13px] font-semibold shadow-sm shadow-blue-600/20 transition"
                >
                  进入控制台
                  <ArrowRight className="size-3.5" />
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => onEnterConsole({ authMode: 'register' })}
                  className="hidden sm:inline-flex rounded-lg border border-slate-200 hover:border-slate-300 bg-white hover:bg-slate-50 px-3 py-1.5 text-xs sm:text-[13px] font-semibold text-slate-700 transition"
                >
                  创建企业空间
                </button>
                <button
                  type="button"
                  onClick={() => onEnterConsole({ authMode: 'login' })}
                  className="inline-flex items-center gap-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white px-3.5 py-1.5 text-xs sm:text-[13px] font-semibold shadow-sm shadow-blue-600/20 transition"
                >
                  进入控制台
                  <ArrowRight className="size-3.5" />
                </button>
              </>
            )}

            <button
              type="button"
              aria-label="展开导航菜单"
              onClick={() => setMobileMenuOpen(v => !v)}
              className="md:hidden p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 transition"
            >
              {mobileMenuOpen ? <X className="size-5" /> : <Menu className="size-5" />}
            </button>
          </div>
        </div>

        {/* 移动端展开导航 */}
        {mobileMenuOpen && (
          <div className="md:hidden border-b border-slate-200 bg-white px-4 py-3 space-y-1 shadow-lg">
            {NAV_LINKS.map(item => (
              <a
                key={item.href}
                href={item.href}
                onClick={() => setMobileMenuOpen(false)}
                className="block rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 hover:text-blue-600"
              >
                {item.label}
              </a>
            ))}
          </div>
        )}
      </header>

      <main className="flex-1">
        {/* Section 0: Hero 左右分栏 */}
        <section className="relative overflow-hidden bg-gradient-to-b from-white via-[#FBFDFF] to-white pt-10 pb-12 sm:pt-14 sm:pb-16">
          <div className="max-w-6xl mx-auto px-4 sm:px-6">
            <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.12fr)] gap-10 lg:gap-12 items-center">
              {/* 左栏：核心定位与转化 */}
              <div className="space-y-6">
                <div className="inline-flex items-center gap-2 rounded-full border border-slate-200/90 bg-white px-3 py-1 text-xs font-medium text-slate-600 shadow-sm shadow-slate-900/[0.03]">
                  <span className="size-2 rounded-full bg-blue-600 animate-pulse" />
                  <span>PostgreSQL RLS 硬隔离 · 国标物理尺寸签发</span>
                </div>

                <div className="space-y-3">
                  <h1 className="text-[34px] sm:text-[44px] font-extrabold tracking-tight leading-[1.16] text-slate-950">
                    企业级合同与电子签章
                    <span className="block text-blue-600 mt-1">多租户安全控章工作台</span>
                  </h1>
                  <p className="text-sm sm:text-[15px] text-slate-500 leading-relaxed max-w-lg">
                    支持单账号多企业无缝切换、实拍红/蓝章智能去底与信封加密、Word 自动转 PDF、本地规则预放定位与跨页骑缝章，全链路不可变审计存证。
                  </p>
                </div>

                {/* 主次 CTA 按钮组 */}
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() =>
                      onEnterConsole(isLoggedIn ? { tab: 'studio' } : { authMode: 'login' })
                    }
                    className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white px-5 py-3 text-sm font-semibold shadow-sm shadow-blue-600/25 transition"
                  >
                    <span>{isLoggedIn ? '进入控制台工作台' : '进入控制台'}</span>
                    <ArrowRight className="size-4" />
                  </button>
                  {isLoggedIn ? (
                    <a
                      href="#architecture"
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 hover:border-slate-300 bg-white hover:bg-slate-50 text-slate-700 px-5 py-3 text-sm font-semibold transition"
                    >
                      查看安全架构
                    </a>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onEnterConsole({ authMode: 'register' })}
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 hover:border-slate-300 bg-white hover:bg-slate-50 text-slate-700 px-5 py-3 text-sm font-semibold transition"
                    >
                      免费创建企业空间
                    </button>
                  )}
                </div>

                {/* 4 枚规格微卡片（单行自适应不折行、不截断） */}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {HERO_CHIPS.map(chip => (
                    <div
                      key={chip.k}
                      className="rounded-lg border border-slate-200/90 bg-white px-2.5 py-1.5 text-xs inline-flex items-center gap-1.5 whitespace-nowrap shadow-[0_1px_2px_rgba(15,23,42,0.02)]"
                    >
                      <span className="font-mono font-bold text-slate-900">{chip.k}</span>
                      <span className="text-slate-500">{chip.v}</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* 右栏：深色可交互电子签章沙盒 */}
              <div>
                <HeroStampSandbox
                  externalPreset={sandboxPreset}
                  isLoggedIn={isLoggedIn}
                  onEnterConsole={() =>
                    onEnterConsole(isLoggedIn ? { tab: 'studio' } : { authMode: 'login' })
                  }
                />
              </div>
            </div>
          </div>
        </section>

        {/* Section 1: 核心指标条（4 等宽纯白圆角卡片） */}
        <section aria-label="核心规格指标" className="bg-white pb-14 sm:pb-16">
          <div className="max-w-6xl mx-auto px-4 sm:px-6">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
              {CORE_METRICS.map(item => (
                <div
                  key={item.label}
                  className="rounded-2xl border border-slate-200/90 bg-white px-5 py-4 sm:py-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
                >
                  <div className={`font-mono text-2xl sm:text-[26px] font-bold tracking-tight tabular-nums ${item.tone}`}>
                    {item.value}
                  </div>
                  <div className="mt-1.5 text-xs text-slate-500">{item.label}</div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Section 2 & 3: 一图看懂 3-Tab 架构区 + 全链路功能能力图谱 */}
        <ArchitectureShowcase
          activeArchTab={activeArchTab}
          onChangeArchTab={setActiveArchTab}
          onApplySandboxPreset={setSandboxPreset}
          onEnterConsole={tab =>
            onEnterConsole(isLoggedIn ? { tab: tab ?? 'studio' } : { tab: tab ?? 'studio', authMode: 'login' })
          }
        />

        {/* Section 4: 3 步上线 · 全链路合规闭环（横向 3 卡 + 虚线箭头连接） */}
        <section id="workflow" className="scroll-mt-16 bg-white border-t border-slate-100 py-14 sm:py-20">
          <div className="max-w-6xl mx-auto px-4 sm:px-6">
            <div className="mb-8">
              <h2 className="text-2xl sm:text-[28px] font-bold tracking-tight text-slate-900">
                3 步上线 · 全链路本地闭环
              </h2>
              <p className="mt-1.5 text-sm text-slate-500">
                从创建企业空间、印章去底加密入库，到合同转档盖章与审计存证，几分钟即可投入日常办公。
              </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-[1fr_auto_1fr_auto_1fr] gap-4 items-center">
              {/* Step 01 */}
              <div className="rounded-2xl border border-slate-200/90 bg-white p-5 space-y-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] h-full flex flex-col justify-between">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-bold text-blue-600">01</span>
                  <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-600">
                    RLS 隔离
                  </span>
                </div>
                <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3 py-3 flex items-center justify-between gap-2 font-mono text-xs">
                  <span className="flex items-center gap-2 text-slate-700 truncate">
                    <span className="size-2 rounded-full bg-blue-600 shrink-0" />
                    seal_contract_42mm.png
                  </span>
                  <span className="text-emerald-600 font-semibold shrink-0">AES ✓</span>
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">入库电子章与授权</h3>
                  <p className="mt-1 text-xs text-slate-500 leading-relaxed">
                    实拍红/蓝章自动抠图去底并信封加密，按章配置经办人权限与有效期。
                  </p>
                </div>
              </div>

              {/* 虚线箭头 1 */}
              <div aria-hidden className="hidden lg:flex items-center justify-center text-blue-400 font-mono text-xs select-none">
                ····→
              </div>

              {/* Step 02 */}
              <div className="rounded-2xl border border-slate-200/90 bg-white p-5 space-y-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] h-full flex flex-col justify-between">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-bold text-blue-600">02</span>
                  <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-600">
                    &lt; 30ms 定位
                  </span>
                </div>
                <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3 py-3 flex items-center justify-between gap-1.5 font-mono text-[11px] text-slate-700">
                  <span className="rounded bg-white border border-slate-200 px-1.5 py-0.5">DOC / DOCX</span>
                  <span className="text-slate-400">→</span>
                  <span className="rounded bg-white border border-slate-200 px-1.5 py-0.5">定版 PDF</span>
                  <span className="text-slate-400">→</span>
                  <span className="rounded bg-blue-50 border border-blue-200 px-1.5 py-0.5 text-blue-700 font-semibold">
                    可视化落章
                  </span>
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">上传合同并可视化盖章</h3>
                  <p className="mt-1 text-xs text-slate-500 leading-relaxed">
                    Word 自动转定版 PDF，规则预放秒级定位，支持自由拖拽、旋转与跨页骑缝。
                  </p>
                </div>
              </div>

              {/* 虚线箭头 2 */}
              <div aria-hidden className="hidden lg:flex items-center justify-center text-blue-400 font-mono text-xs select-none">
                ····→
              </div>

              {/* Step 03 */}
              <div className="rounded-2xl border border-slate-200/90 bg-white p-5 space-y-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] h-full flex flex-col justify-between">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-bold text-blue-600">03</span>
                  <span className="rounded-md bg-emerald-50 border border-emerald-200/60 px-2 py-0.5 font-mono text-[11px] text-emerald-700">
                    Append-only
                  </span>
                </div>
                <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3 py-3 flex items-center gap-2.5">
                  <span className="size-2 rounded-full bg-emerald-500 shrink-0" />
                  <div className="flex-1 h-2 rounded-full bg-slate-200 overflow-hidden">
                    <div className="h-full w-4/5 rounded-full bg-emerald-500" />
                  </div>
                  <span className="font-mono text-[11px] text-slate-500 shrink-0">SHA-256</span>
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">双模式签发与审计追溯</h3>
                  <p className="mt-1 text-xs text-slate-500 leading-relaxed">
                    正片叠底或栅格化签发成品，三阶段哈希与用印日志永久留痕可查。
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Section 5: 双栏高频问答 + 安全与架构图解 */}
        <section
          id="faq"
          className="scroll-mt-16 bg-[#F8FAFC] border-y border-slate-200/80 py-14 sm:py-20"
        >
          <div className="max-w-6xl mx-auto px-4 sm:px-6">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-10 items-start">
              {/* 左栏：高频问答 */}
              <div>
                <div className="flex items-center justify-between mb-5">
                  <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
                    高频问答
                  </h2>
                  <span className="text-xs font-mono text-slate-400">
                    精选 {FAQ_ITEMS.length} 问
                  </span>
                </div>

                <div className="space-y-2.5">
                  {FAQ_ITEMS.map((item, idx) => {
                    const isOpen = openFaqIndex === idx;
                    return (
                      <div
                        key={item.q}
                        className={`rounded-2xl border transition ${
                          isOpen
                            ? 'border-blue-200 bg-blue-50/40'
                            : 'border-slate-200/90 bg-white hover:border-slate-300'
                        }`}
                      >
                        <button
                          type="button"
                          aria-expanded={isOpen}
                          onClick={() => setOpenFaqIndex(isOpen ? -1 : idx)}
                          className="w-full px-4 sm:px-5 py-3.5 text-left flex items-center justify-between gap-3"
                        >
                          <span className="text-sm font-semibold text-slate-900 leading-snug">
                            {item.q}
                          </span>
                          <span className={`shrink-0 ${isOpen ? 'text-blue-600' : 'text-slate-400'}`}>
                            {isOpen ? <Minus className="size-4" /> : <Plus className="size-4" />}
                          </span>
                        </button>
                        {isOpen && (
                          <div className="px-4 sm:px-5 pb-4 text-xs sm:text-[13px] text-slate-600 leading-relaxed">
                            {item.a}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* 右栏：安全与架构图解（对标 GitStar 实战图解） */}
              <div>
                <div className="flex items-center justify-between mb-5">
                  <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
                    架构与安全图解
                  </h2>
                  <a
                    href="#architecture"
                    className="text-xs font-semibold text-blue-600 hover:text-blue-700 transition"
                  >
                    交互式架构验证 →
                  </a>
                </div>

                <div className="space-y-3">
                  {TECH_GUIDES.map(guide => (
                    <button
                      key={guide.id}
                      type="button"
                      onClick={() => setActiveGuide(guide)}
                      className="group w-full text-left rounded-2xl border border-slate-200/90 bg-white hover:border-blue-300 hover:shadow-sm p-3.5 transition flex items-center gap-4"
                    >
                      <div className="w-[104px] h-[60px] rounded-lg overflow-hidden shrink-0 border border-slate-800/10">
                        {guide.thumb}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 text-[11px]">
                          <span className="rounded bg-slate-100 px-2 py-0.5 font-medium text-slate-600">
                            {guide.category}
                          </span>
                          <span className="font-mono text-slate-400">{guide.readTime}</span>
                        </div>
                        <div className="mt-1.5 text-sm font-bold text-slate-900 group-hover:text-blue-600 transition line-clamp-2 leading-snug">
                          {guide.title}
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Section 6: 底部深色圆角 CTA Banner（对标 gitstar.cc 底部暗色横幅） */}
        <section className="bg-white py-12 sm:py-16">
          <div className="max-w-6xl mx-auto px-4 sm:px-6">
            <div className="relative overflow-hidden rounded-2xl bg-[#0B1220] border border-slate-800 px-6 sm:px-10 py-8 sm:py-10 flex flex-col lg:flex-row lg:items-center justify-between gap-6 shadow-[0_20px_50px_-24px_rgba(15,23,42,0.65)]">
              <div
                aria-hidden
                className="pointer-events-none absolute -right-12 -top-16 h-56 w-72 rounded-full bg-blue-500/25 blur-3xl"
              />
              <div className="relative space-y-2 max-w-2xl">
                <div className="inline-flex items-center gap-1.5 text-xs font-mono text-blue-300">
                  <ShieldCheck className="size-3.5" />
                  <span>MULTI-TENANT RLS · AES-256-GCM · APPEND-ONLY AUDIT</span>
                </div>
                <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-white">
                  立即进入印契云控制台，开启企业级安全用印
                </h2>
                <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
                  无需繁琐配置，登录或创建专属企业工作空间，即刻使用智能抠图、规则预放定位与跨页骑缝章。
                </p>
              </div>
              <div className="relative flex flex-wrap items-center gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    onEnterConsole(isLoggedIn ? { tab: 'studio' } : { authMode: 'login' })
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl bg-blue-500 hover:bg-blue-400 text-white px-5 py-3 text-sm font-semibold shadow-lg shadow-blue-600/25 transition"
                >
                  <span>{isLoggedIn ? '进入控制台工作台' : '进入控制台'}</span>
                  <ArrowRight className="size-4" />
                </button>
                {!isLoggedIn && (
                  <button
                    type="button"
                    onClick={() => onEnterConsole({ authMode: 'register' })}
                    className="rounded-xl border border-white/15 bg-white/[0.06] hover:bg-white/[0.12] text-slate-100 px-5 py-3 text-sm font-semibold transition"
                  >
                    免费创建企业空间
                  </button>
                )}
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Footer：清爽极简 4 列页脚 */}
      <footer className="bg-white border-t border-slate-200/80 py-10 sm:py-12">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-8 text-xs">
          <div className="lg:col-span-2 space-y-3">
            <div className="flex items-center gap-2">
              <img src="/brand.svg" alt="印契云" className="size-6" />
              <span className="text-sm font-bold text-slate-900">印契云 SaaS</span>
            </div>
            <p className="text-slate-500 leading-relaxed max-w-xs">
              企业级多租户合同与电子签章工作台。行级硬隔离、实拍去底加密、规则预放定位、跨页骑缝与不可变存证。
            </p>
            <div className="font-mono text-[11px] text-slate-400">
              heto.cc · Multi-Tenant Contract &amp; Seal Cloud
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="font-semibold text-slate-900">核心能力</div>
            <ul className="space-y-2 text-slate-500">
              <li>
                <a href="#hero-sandbox" className="hover:text-blue-600 transition">
                  实时盖章沙盒
                </a>
              </li>
              <li>
                <a href="#features" className="hover:text-blue-600 transition">
                  全链路能力图谱
                </a>
              </li>
              <li>
                <a href="#workflow" className="hover:text-blue-600 transition">
                  三步上线闭环
                </a>
              </li>
              <li>
                <a href="#faq" className="hover:text-blue-600 transition">
                  常见问题解答
                </a>
              </li>
            </ul>
          </div>

          <div className="space-y-2.5">
            <div className="font-semibold text-slate-900">安全架构</div>
            <ul className="space-y-2 text-slate-500">
              <li>
                <button type="button" onClick={() => jumpToArchTab(0)} className="hover:text-blue-600 transition">
                  PostgreSQL FORCE RLS
                </button>
              </li>
              <li>
                <button type="button" onClick={() => jumpToArchTab(1)} className="hover:text-blue-600 transition">
                  HKDF + AES-256 加密
                </button>
              </li>
              <li>
                <button type="button" onClick={() => jumpToArchTab(2)} className="hover:text-blue-600 transition">
                  双模式签发与审计
                </button>
              </li>
            </ul>
          </div>

          <div className="space-y-2.5">
            <div className="font-semibold text-slate-900">控制台入口</div>
            <ul className="space-y-2 text-slate-500">
              <li>
                <button
                  type="button"
                  onClick={() => onEnterConsole({ tab: 'studio' })}
                  className="hover:text-blue-600 transition"
                >
                  盖章工作台
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onEnterConsole({ tab: 'contracts' })}
                  className="hover:text-blue-600 transition"
                >
                  合同台账
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onEnterConsole({ tab: 'seals' })}
                  className="hover:text-blue-600 transition"
                >
                  电子章库
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onEnterConsole({ tab: 'audit' })}
                  className="hover:text-blue-600 transition"
                >
                  用印审计
                </button>
              </li>
            </ul>
          </div>
        </div>
      </footer>

      {/* 技术图解详情弹窗 */}
      <ModalPortal
        open={Boolean(activeGuide)}
        onClose={() => setActiveGuide(null)}
        className="flex items-center justify-center p-4"
      >
        {activeGuide && (
          <div className="animate-modal w-full max-w-lg rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-100">
              <div className="flex items-center gap-2 text-xs">
                <span className="rounded bg-blue-50 text-blue-700 px-2 py-0.5 font-semibold">
                  {activeGuide.category}
                </span>
                <span className="font-mono text-slate-400">阅读约 {activeGuide.readTime}</span>
              </div>
              <button
                type="button"
                aria-label="关闭弹窗"
                onClick={() => setActiveGuide(null)}
                className="p-1 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition"
              >
                <X className="size-4" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <h3 className="text-base sm:text-lg font-bold text-slate-900 leading-snug">
                {activeGuide.title}
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                {activeGuide.summary}
              </p>
              <ul className="space-y-2.5 pt-1">
                {activeGuide.points.map(point => (
                  <li key={point} className="flex items-start gap-2 text-xs sm:text-[13px] text-slate-700 leading-relaxed">
                    <CheckCircle2 className="size-4 text-blue-600 shrink-0 mt-0.5" />
                    <span>{point}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-100 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => jumpToArchTab(activeGuide.archTab)}
                className="text-xs font-semibold text-blue-600 hover:text-blue-700 transition"
              >
                前往交互架构图验证 →
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveGuide(null);
                  onEnterConsole({ tab: 'studio' });
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white px-3.5 py-2 text-xs font-semibold transition"
              >
                进入控制台
                <ArrowRight className="size-3.5" />
              </button>
            </div>
          </div>
        )}
      </ModalPortal>
    </div>
  );
};
