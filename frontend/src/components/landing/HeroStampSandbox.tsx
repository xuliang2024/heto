import React, { useEffect, useState } from 'react';
import { ArrowRight, RefreshCw, ShieldCheck, Sparkles } from 'lucide-react';

export type SandboxSealKey = 'contract' | 'official' | 'finance' | 'legal_person';
export type SandboxOutputMode = 'vector_overlay' | 'flattened_image';

export interface SandboxPreset {
  seal?: SandboxSealKey;
  outputMode?: SandboxOutputMode;
  ruleSnap?: boolean;
  seamEnabled?: boolean;
  naturalTilt?: boolean;
  contractIdx?: number;
  nonce?: number;
}

interface HeroStampSandboxProps {
  externalPreset?: SandboxPreset | null;
  isLoggedIn: boolean;
  onEnterConsole: () => void;
}

const SAMPLE_CONTRACTS = [
  {
    name: '年度技术服务框架协议.pdf',
    badge: '6页 · PDF',
    pages: 6,
    partyA: '星云智联科技有限公司',
    partyB: '明远数科信息技术有限公司',
    no: 'HT-2026-0418',
    date: '2026-12-14',
    matchKeyword: '甲方（盖章）',
    elapsedMs: 14,
  },
  {
    name: '企业 SaaS 采购与维保合同.docx',
    badge: '4页 · DOCX',
    pages: 4,
    partyA: '星云智联科技有限公司',
    partyB: '启航云创软件有限公司',
    no: 'HT-2026-0502',
    date: '2026-12-14',
    matchKeyword: '采购方签章处',
    elapsedMs: 19,
  },
] as const;

const SEAL_SPECS: Record<
  SandboxSealKey,
  {
    label: string;
    fullName: string;
    sizeText: string;
    color: string;
    shape: 'circle' | 'oval' | 'square';
    widthPx: number;
    heightPx: number;
  }
> = {
  contract: {
    label: '合同章',
    fullName: '合同专用章',
    sizeText: '42×42 mm',
    color: '#DC2626',
    shape: 'circle',
    widthPx: 74,
    heightPx: 74,
  },
  official: {
    label: '公司公章',
    fullName: '公司公章',
    sizeText: '42×42 mm',
    color: '#C81E1E',
    shape: 'circle',
    widthPx: 74,
    heightPx: 74,
  },
  finance: {
    label: '财务章',
    fullName: '财务专用章',
    sizeText: '45×30 mm',
    color: '#DC2626',
    shape: 'oval',
    widthPx: 80,
    heightPx: 54,
  },
  legal_person: {
    label: '法人章',
    fullName: '法定代表人名章',
    sizeText: '18×18 mm',
    color: '#DC2626',
    shape: 'square',
    widthPx: 42,
    heightPx: 42,
  },
};

const AUDIT_FEED = [
  'PyMuPDF 倒序规则命中 "甲方（盖章）" · 14ms · 0 外发',
  'HKDF(tenant_id) + AES-256-GCM 内存解密印章原图',
  '签发完成 · SHA-256 9f4e...c81a · Append-only 已存证',
  '跨页骑缝章按页均分切图 · bleed 1.5mm · 拼合校验通过',
];

function RealisticSealSvg({
  type,
  className = '',
}: {
  type: SandboxSealKey;
  className?: string;
}) {
  const spec = SEAL_SPECS[type];
  if (spec.shape === 'square') {
    return (
      <svg viewBox="0 0 64 64" className={className} aria-hidden>
        <rect
          x="4"
          y="4"
          width="56"
          height="56"
          rx="4"
          fill="none"
          stroke={spec.color}
          strokeWidth="4.2"
        />
        <rect
          x="10"
          y="10"
          width="44"
          height="44"
          rx="2"
          fill="none"
          stroke={spec.color}
          strokeWidth="1.2"
          strokeOpacity="0.65"
        />
        <g fill={spec.color} fontWeight="700" fontSize="16" textAnchor="middle">
          <text x="41" y="29">陈</text>
          <text x="41" y="49">明</text>
          <text x="23" y="29">之</text>
          <text x="23" y="49">印</text>
        </g>
      </svg>
    );
  }

  if (spec.shape === 'oval') {
    return (
      <svg viewBox="0 0 120 80" className={className} aria-hidden>
        <ellipse
          cx="60"
          cy="40"
          rx="55"
          ry="35"
          fill="none"
          stroke={spec.color}
          strokeWidth="3.2"
        />
        <ellipse
          cx="60"
          cy="40"
          rx="49"
          ry="29.5"
          fill="none"
          stroke={spec.color}
          strokeWidth="1"
          strokeOpacity="0.7"
        />
        <text
          x="60"
          y="27"
          textAnchor="middle"
          fill={spec.color}
          fontSize="9.5"
          fontWeight="700"
          letterSpacing="1"
        >
          星云智联科技有限公司
        </text>
        <line x1="25" y1="36" x2="95" y2="36" stroke={spec.color} strokeWidth="0.9" strokeOpacity="0.55" />
        <text
          x="60"
          y="50"
          textAnchor="middle"
          fill={spec.color}
          fontSize="11"
          fontWeight="700"
          letterSpacing="1.8"
        >
          财务专用章
        </text>
        <text
          x="60"
          y="63"
          textAnchor="middle"
          fill={spec.color}
          fontSize="7"
          fontFamily="ui-monospace, SFMono-Regular, monospace"
          opacity="0.8"
        >
          DEMO-88001234
        </text>
      </svg>
    );
  }

  return (
    <svg viewBox="0 0 120 120" className={className} aria-hidden>
      <defs>
        <path id={`sealArc-${type}`} d="M 18,60 A 42,42 0 1,1 102,60" />
      </defs>
      <circle cx="60" cy="60" r="55" fill="none" stroke={spec.color} strokeWidth="3.6" />
      <circle
        cx="60"
        cy="60"
        r="50"
        fill="none"
        stroke={spec.color}
        strokeWidth="1"
        strokeOpacity="0.65"
      />
      <text fill={spec.color} fontSize="10.2" fontWeight="700" letterSpacing="2">
        <textPath href={`#sealArc-${type}`} startOffset="50%" textAnchor="middle">
          星云智联科技有限公司
        </textPath>
      </text>
      <polygon
        points="60,36 65,51 81,51 68,60 73,75 60,66 47,75 52,60 39,51 55,51"
        fill={spec.color}
      />
      <text
        x="60"
        y="93"
        textAnchor="middle"
        fill={spec.color}
        fontSize="10.5"
        fontWeight="700"
        letterSpacing="1.5"
      >
        {type === 'contract' ? '合同专用章' : '公司公章'}
      </text>
    </svg>
  );
}

export const HeroStampSandbox: React.FC<HeroStampSandboxProps> = ({
  externalPreset,
  isLoggedIn,
  onEnterConsole,
}) => {
  const [contractIdx, setContractIdx] = useState(0);
  const [sealType, setSealType] = useState<SandboxSealKey>('contract');
  const [outputMode, setOutputMode] = useState<SandboxOutputMode>('vector_overlay');
  const [ruleSnap, setRuleSnap] = useState(true);
  const [seamEnabled, setSeamEnabled] = useState(true);
  const [naturalTilt, setNaturalTilt] = useState(true);
  const [partyTarget, setPartyTarget] = useState<'A' | 'B'>('A');
  const [tickerIdx, setTickerIdx] = useState(0);
  const [pulseHighlight, setPulseHighlight] = useState(false);

  // 响应下方功能图谱联动切换
  useEffect(() => {
    if (!externalPreset) return;
    if (externalPreset.seal !== undefined) setSealType(externalPreset.seal);
    if (externalPreset.outputMode !== undefined) setOutputMode(externalPreset.outputMode);
    if (externalPreset.ruleSnap !== undefined) setRuleSnap(externalPreset.ruleSnap);
    if (externalPreset.seamEnabled !== undefined) setSeamEnabled(externalPreset.seamEnabled);
    if (externalPreset.naturalTilt !== undefined) setNaturalTilt(externalPreset.naturalTilt);
    if (externalPreset.contractIdx !== undefined) setContractIdx(externalPreset.contractIdx);
    setPulseHighlight(true);
    const t = window.setTimeout(() => setPulseHighlight(false), 900);
    return () => window.clearTimeout(t);
  }, [externalPreset]);

  // 定时轮播模拟实时审计流
  useEffect(() => {
    const timer = window.setInterval(() => {
      setTickerIdx(prev => (prev + 1) % AUDIT_FEED.length);
    }, 3200);
    return () => window.clearInterval(timer);
  }, []);

  const contract = SAMPLE_CONTRACTS[contractIdx];
  const spec = SEAL_SPECS[sealType];
  const angleDeg = naturalTilt ? (partyTarget === 'A' ? -7 : 5) : 0;

  // 坐标随目标栏切换，形成点击可交互体验
  const stampLeftPercent = partyTarget === 'A' ? 28 : 70;
  const stampTopPercent = sealType === 'legal_person' ? 68 : 57;

  return (
    <div
      id="hero-sandbox"
      className={`relative rounded-[20px] bg-[#0B1220] text-slate-100 border transition-all duration-300 shadow-[0_24px_64px_-20px_rgba(15,23,42,0.52)] p-4 sm:p-5 overflow-hidden ${
        pulseHighlight
          ? 'border-blue-400 ring-2 ring-blue-500/40'
          : 'border-slate-800/90 ring-1 ring-white/[0.06]'
      }`}
    >
      {/* 顶部克制环境光 */}
      <div
        aria-hidden
        className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 h-44 w-4/5 rounded-full bg-blue-500/20 blur-3xl"
      />

      <div className="relative space-y-3.5">
        {/* 顶部栏：合同切换 + 状态徽章 */}
        <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setContractIdx(prev => (prev + 1) % SAMPLE_CONTRACTS.length)}
            title="点击切换演示合同"
            className="inline-flex items-center gap-2 rounded-full bg-white/[0.06] hover:bg-white/[0.11] border border-white/10 px-3 py-1 text-xs transition min-w-0 max-w-full"
          >
            <span className="size-2 rounded-full bg-emerald-400 shrink-0 shadow-[0_0_8px_rgba(52,211,153,0.9)]" />
            <span className="font-mono text-slate-100 truncate max-w-[165px] sm:max-w-[195px]">
              {contract.name}
            </span>
            <span className="hidden sm:inline text-[11px] text-slate-400 font-mono shrink-0">
              {contract.badge}
            </span>
            <RefreshCw className="size-3 text-slate-400 shrink-0" />
          </button>

          <div
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-mono shrink-0 whitespace-nowrap ${
              outputMode === 'flattened_image'
                ? 'border-amber-400/35 bg-amber-400/10 text-amber-300'
                : 'border-emerald-400/35 bg-emerald-400/10 text-emerald-300'
            }`}
          >
            <ShieldCheck className="size-3.5 shrink-0" />
            <span>
              {outputMode === 'flattened_image' ? '防篡改栅格' : '正片叠底'} · {spec.sizeText}
            </span>
          </div>
        </div>

        {/* 控制行 1：印章类型 + 输出模式 */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] text-slate-400 mr-0.5">印章</span>
            <div className="inline-flex rounded-lg bg-white/[0.05] p-0.5 border border-white/[0.07]">
              {(Object.keys(SEAL_SPECS) as SandboxSealKey[]).map(key => {
                const active = sealType === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setSealType(key)}
                    className={`px-2 py-1 rounded-md text-[11px] font-medium transition ${
                      active
                        ? 'bg-blue-500 text-white shadow-sm'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {SEAL_SPECS[key].label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-[11px] text-slate-400">签发</span>
            <div className="inline-flex rounded-lg bg-white/[0.05] p-0.5 border border-white/[0.07]">
              <button
                type="button"
                onClick={() => setOutputMode('vector_overlay')}
                className={`px-2 py-1 rounded-md text-[11px] font-medium transition ${
                  outputMode === 'vector_overlay'
                    ? 'bg-emerald-500 text-slate-950 font-semibold'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                正片叠底
              </button>
              <button
                type="button"
                onClick={() => setOutputMode('flattened_image')}
                className={`px-2 py-1 rounded-md text-[11px] font-medium transition ${
                  outputMode === 'flattened_image'
                    ? 'bg-amber-400 text-slate-950 font-semibold'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                栅格锁定
              </button>
            </div>
          </div>
        </div>

        {/* 控制行 2：4 枚快捷能力开关（类比 GitStar 的 4 曲线胶囊栏） */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-[11px]">
          <button
            type="button"
            onClick={() => {
              setRuleSnap(v => !v);
              setPartyTarget('A');
            }}
            className={`px-2.5 py-1.5 rounded-lg border font-medium transition text-center ${
              ruleSnap
                ? 'border-blue-400/50 bg-blue-500/15 text-blue-200'
                : 'border-white/10 bg-white/[0.03] text-slate-400 hover:text-slate-200'
            }`}
          >
            规则预放定位
          </button>
          <button
            type="button"
            onClick={() => setSeamEnabled(v => !v)}
            className={`px-2.5 py-1.5 rounded-lg border font-medium transition text-center ${
              seamEnabled
                ? 'border-blue-400/50 bg-blue-500/15 text-blue-200'
                : 'border-white/10 bg-white/[0.03] text-slate-400 hover:text-slate-200'
            }`}
          >
            跨页骑缝章
          </button>
          <button
            type="button"
            onClick={() => setNaturalTilt(v => !v)}
            className={`px-2.5 py-1.5 rounded-lg border font-medium transition text-center ${
              naturalTilt
                ? 'border-blue-400/50 bg-blue-500/15 text-blue-200'
                : 'border-white/10 bg-white/[0.03] text-slate-400 hover:text-slate-200'
            }`}
          >
            自然微倾 {naturalTilt ? `${angleDeg}°` : '0°'}
          </button>
          <button
            type="button"
            onClick={() => setPartyTarget(prev => (prev === 'A' ? 'B' : 'A'))}
            className="px-2.5 py-1.5 rounded-lg border border-white/10 bg-white/[0.04] hover:bg-white/[0.08] text-slate-200 font-medium transition text-center"
          >
            切换落章：{partyTarget === 'A' ? '甲方' : '乙方'}
          </button>
        </div>

        {/* 核心可视化签章预览画布 */}
        <div className="rounded-xl bg-[#070C16] border border-slate-800/80 p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
            <span className="inline-flex items-center gap-1.5 truncate">
              <Sparkles className="size-3 text-blue-400 shrink-0" />
              <span>
                {ruleSnap
                  ? `PyMuPDF 规则命中 "${contract.matchKeyword}" · ${contract.elapsedMs}ms`
                  : '自由落章模式 · 点击下方甲/乙方栏切换位置'}
              </span>
            </span>
            <span className="font-mono text-[10px] text-slate-500 shrink-0">1:1 mm</span>
          </div>

          {/* 拟真合同签章页纸面 */}
          <div className="relative rounded-lg bg-[#FCFDFE] text-slate-800 border border-slate-300/70 px-4 py-3.5 overflow-hidden select-none shadow-inner">
            {/* 栅格防篡改模式下叠加极轻的防伪扫描线感 */}
            {outputMode === 'flattened_image' && (
              <div
                aria-hidden
                className="pointer-events-none absolute inset-0 opacity-[0.06]"
                style={{
                  backgroundImage:
                    'repeating-linear-gradient(0deg, #0f172a 0px, #0f172a 1px, transparent 1px, transparent 4px)',
                }}
              />
            )}

            {/* 页眉 */}
            <div className="flex items-center justify-between border-b border-slate-200 pb-2 text-[10px] text-slate-400 font-mono">
              <span>{contract.no} · 签署页</span>
              <span>第 {contract.pages} / {contract.pages} 页</span>
            </div>

            {/* 模拟合同正线条 */}
            <div className="mt-2.5 space-y-1.5">
              <div className="h-1.5 w-full rounded-full bg-slate-200/90" />
              <div className="h-1.5 w-11/12 rounded-full bg-slate-200/80" />
              <div className="h-1.5 w-2/3 rounded-full bg-slate-200/70" />
            </div>

            {/* 甲乙方双栏签章区域（支持点击交互） */}
            <div className="mt-3.5 grid grid-cols-2 gap-3 text-[11px] leading-relaxed">
              <button
                type="button"
                onClick={() => setPartyTarget('A')}
                className={`relative text-left rounded-md p-2 transition border ${
                  ruleSnap && partyTarget === 'A'
                    ? 'border-dashed border-blue-500 bg-blue-50/45'
                    : 'border-transparent hover:border-slate-200 hover:bg-slate-50/80'
                }`}
              >
                {ruleSnap && partyTarget === 'A' && (
                  <span className="absolute -top-2 right-1.5 rounded bg-blue-600 px-1.5 py-px text-[9px] font-mono text-white shadow-sm">
                    RULE MATCH
                  </span>
                )}
                <div className="font-semibold text-slate-800">甲方（盖章）：</div>
                <div className="text-[10px] text-slate-500 truncate mt-0.5">{contract.partyA}</div>
                <div className="text-[10px] text-slate-400 font-mono mt-2">日期：{contract.date}</div>
              </button>

              <button
                type="button"
                onClick={() => setPartyTarget('B')}
                className={`relative text-left rounded-md p-2 transition border ${
                  partyTarget === 'B'
                    ? 'border-dashed border-blue-500 bg-blue-50/45'
                    : 'border-transparent hover:border-slate-200 hover:bg-slate-50/80'
                }`}
              >
                <div className="font-semibold text-slate-800">乙方（盖章）：</div>
                <div className="text-[10px] text-slate-500 truncate mt-0.5">{contract.partyB}</div>
                <div className="text-[10px] text-slate-400 font-mono mt-2">日期：{contract.date}</div>
              </button>
            </div>

            {/* 动态落章图层 */}
            <div
              aria-hidden
              className={`pointer-events-none absolute transition-all duration-300 ease-out ${
                outputMode === 'vector_overlay' ? 'seal-multiply opacity-95' : 'opacity-90'
              }`}
              style={{
                left: `${stampLeftPercent}%`,
                top: `${stampTopPercent}%`,
                width: `${spec.widthPx}px`,
                height: `${spec.heightPx}px`,
                transform: `translate(-50%, -50%) rotate(${angleDeg}deg)`,
              }}
            >
              <RealisticSealSvg type={sealType} className="w-full h-full drop-shadow-[0_0_1px_rgba(220,38,38,0.18)]" />
            </div>

            {/* 右侧边缘跨页骑缝红印切片 */}
            {seamEnabled && (
              <div
                aria-hidden
                className="pointer-events-none absolute right-0 top-1/2 -translate-y-1/2 w-[14px] h-[64px] overflow-hidden seal-multiply transition-opacity duration-300"
                title="跨页骑缝章边缘切片"
              >
                <div className="w-[64px] h-[64px] -translate-x-[50px]">
                  <RealisticSealSvg type="contract" className="w-full h-full" />
                </div>
              </div>
            )}

            {/* 底部状态水印角标 */}
            <div className="mt-2 flex items-center justify-between text-[9px] font-mono text-slate-400">
              <span>
                {outputMode === 'vector_overlay'
                  ? '/BM /Multiply · 保留可复制文字层'
                  : '300 DPI Flattened · 防提取防篡改'}
              </span>
              {seamEnabled && <span className="text-red-500/80">骑缝章右侧已对齐 →</span>}
            </div>
          </div>

          {/* 跨页骑缝章拼合校验条（类比 GitStar 24H 格条） */}
          <div className="flex items-center gap-2 pt-0.5">
            <span className="font-mono text-[10px] text-slate-400 shrink-0 w-10">
              {seamEnabled ? `${contract.pages}P 骑缝` : '骑缝关'}
            </span>
            <div className="flex-1 grid gap-1" style={{ gridTemplateColumns: `repeat(${contract.pages}, minmax(0, 1fr))` }}>
              {Array.from({ length: contract.pages }, (_, idx) => (
                <div
                  key={idx}
                  className={`relative h-5 rounded border flex items-center justify-between px-1.5 font-mono text-[9px] overflow-hidden transition ${
                    seamEnabled
                      ? 'border-red-500/35 bg-red-500/10 text-red-200'
                      : 'border-slate-800 bg-slate-900/80 text-slate-500'
                  }`}
                >
                  <span>P{idx + 1}</span>
                  {seamEnabled && (
                    <span
                      className="h-3.5 w-1.5 rounded-sm bg-red-500/85"
                      style={{
                        opacity: 0.45 + Math.sin(((idx + 0.5) / contract.pages) * Math.PI) * 0.55,
                      }}
                    />
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* 实时模拟存证滚动条（类比 LIVE SIM） */}
        <div className="flex items-center gap-2.5 rounded-lg bg-white/[0.04] border border-white/[0.08] px-3 py-2 text-[11px] font-mono overflow-hidden">
          <span className="shrink-0 rounded bg-blue-500/20 border border-blue-400/30 px-1.5 py-0.5 text-[10px] font-semibold text-blue-300">
            AUDIT SIM
          </span>
          <span key={tickerIdx} className="animate-ticker text-slate-300 truncate">
            {AUDIT_FEED[tickerIdx]}
          </span>
        </div>

        {/* 底部三列指标 + 全宽进入控制台 CTA */}
        <div className="grid grid-cols-3 gap-2 pt-0.5 text-left">
          <div>
            <div className="text-[11px] text-slate-400">国标物理尺寸</div>
            <div className="mt-0.5 font-mono text-sm font-bold text-white tabular-nums">
              {spec.sizeText}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">规则预放开销</div>
            <div className="mt-0.5 font-mono text-sm font-bold text-emerald-400 tabular-nums">
              ¥0 <span className="text-[11px] font-normal text-slate-400">({contract.elapsedMs}ms)</span>
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">安全审计链</div>
            <div className="mt-0.5 font-mono text-sm font-bold text-blue-300 tabular-nums">
              SHA-256
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={onEnterConsole}
          className="w-full py-2.5 px-4 rounded-xl bg-blue-500 hover:bg-blue-400 active:bg-blue-600 text-white font-semibold text-sm inline-flex items-center justify-center gap-2 shadow-lg shadow-blue-600/25 transition"
        >
          <span>{isLoggedIn ? '进入印契云控制台继续工作' : '进入控制台体验完整盖章工作台'}</span>
          <ArrowRight className="size-4" />
        </button>
      </div>
    </div>
  );
};
