import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ImagePlus,
  KeyRound,
  Loader2,
  Lock,
  Plus,
  Shield,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import type { SealItem } from '../types/api';
import { ModalPortal, ToggleSwitch, useToast } from './ui/Feedback';
import { SealAuthModal } from './SealAuthModal';

interface Props {
  tenantName: string;
  userRole: string;
  seals: SealItem[];
  onRefresh: () => Promise<void>;
  onGoEnterpriseMembers?: () => void;
}

const SEAL_TYPE_META: Record<string, { label: string; badgeClass: string }> = {
  contract: { label: '合同章', badgeClass: 'bg-red-50 text-red-700 border-red-200/80' },
  official: { label: '公司公章', badgeClass: 'bg-rose-50 text-rose-700 border-rose-200/80' },
  finance: { label: '财务章', badgeClass: 'bg-blue-50 text-blue-700 border-blue-200/80' },
  legal_person: { label: '法人名章', badgeClass: 'bg-amber-50 text-amber-700 border-amber-200/80' },
};

const SIZE_PRESETS = [
  { label: '42×42mm 公章/合同章', w: 42, h: 42, type: 'contract' },
  { label: '45×30mm 财务椭圆章', w: 45, h: 30, type: 'finance' },
  { label: '18×18mm 法人名章', w: 18, h: 18, type: 'legal_person' },
];

export const SealsView: React.FC<Props> = ({
  tenantName,
  userRole,
  seals,
  onRefresh,
  onGoEnterpriseMembers,
}) => {
  const { showToast } = useToast();
  const canManage = userRole === 'owner' || userRole === 'seal_admin';
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'frozen'>('all');
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [authSeal, setAuthSeal] = useState<SealItem | null>(null);

  const [showModal, setShowModal] = useState(false);
  const [srcBlob, setSrcBlob] = useState<Blob | null>(null);
  const [srcFilename, setSrcFilename] = useState('seal_upload.png');
  const [srcUrl, setSrcUrl] = useState('');
  const [isDraggingImg, setIsDraggingImg] = useState(false);
  const [extractedDataUrl, setExtractedDataUrl] = useState('');
  const [threshold, setThreshold] = useState(35);
  const [gain, setGain] = useState(1.35);
  const [colorMode, setColorMode] = useState<'red' | 'blue'>('red');
  const [name, setName] = useState('业务专用章');
  const [entityName, setEntityName] = useState(tenantName);
  const [sealType, setSealType] = useState('contract');
  const [widthMm, setWidthMm] = useState(42);
  const [heightMm, setHeightMm] = useState(42);
  const [extracting, setExtracting] = useState(false);
  const [loadingDemo, setLoadingDemo] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const extractSeqRef = useRef(0);
  const srcUrlRef = useRef('');

  const replaceSrcUrl = (nextUrl: string) => {
    if (srcUrlRef.current) URL.revokeObjectURL(srcUrlRef.current);
    srcUrlRef.current = nextUrl;
    setSrcUrl(nextUrl);
  };

  useEffect(() => {
    return () => {
      if (srcUrlRef.current) URL.revokeObjectURL(srcUrlRef.current);
    };
  }, []);

  function resetModalState() {
    replaceSrcUrl('');
    setSrcBlob(null);
    setSrcFilename('seal_upload.png');
    setIsDraggingImg(false);
    setExtractedDataUrl('');
    setThreshold(35);
    setGain(1.35);
    setColorMode('red');
    setName('业务专用章');
    setEntityName(tenantName);
    setSealType('contract');
    setWidthMm(42);
    setHeightMm(42);
    setFormError('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  function closeModal() {
    if (saving) return;
    setShowModal(false);
    resetModalState();
  }

  // 防抖自动实时抠图预览（兼容鼠标、键盘、触控）
  useEffect(() => {
    if (!showModal || !srcBlob) return;
    const seq = ++extractSeqRef.current;
    const timer = window.setTimeout(async () => {
      setExtracting(true);
      setFormError('');
      try {
        const res = await api.extractSealPreview(srcBlob, threshold, gain, colorMode);
        if (seq === extractSeqRef.current) {
          setExtractedDataUrl(res.image_base64);
        }
      } catch (err) {
        if (seq === extractSeqRef.current) {
          setFormError(err instanceof Error ? err.message : '印章去底提取失败');
        }
      } finally {
        if (seq === extractSeqRef.current) {
          setExtracting(false);
        }
      }
    }, 220);

    return () => window.clearTimeout(timer);
  }, [showModal, srcBlob, threshold, gain, colorMode]);

  function applyImageFile(f: File | null) {
    if (!f) return;
    if (!f.type.startsWith('image/')) {
      setFormError('仅支持上传 PNG / JPG / WebP 等常见图片格式');
      return;
    }
    setFormError('');
    setSrcBlob(f);
    setSrcFilename(f.name || 'seal_upload.png');
    replaceSrcUrl(URL.createObjectURL(f));
  }

  async function loadDemoPaper() {
    setLoadingDemo(true);
    setFormError('');
    try {
      const blob = await api.fetchDemoPaperPhotoBlob();
      setSrcBlob(blob);
      setSrcFilename('demo_paper_seal.png');
      replaceSrcUrl(URL.createObjectURL(blob));
    } catch (err) {
      setFormError(err instanceof Error ? err.message : '加载示例白纸红章失败');
    } finally {
      setLoadingDemo(false);
    }
  }

  async function handleSaveSeal(e: React.FormEvent) {
    e.preventDefault();
    if (!srcBlob) {
      setFormError('请先上传本地印章照片，或点击「体验示例白纸实拍红章」');
      return;
    }
    setFormError('');
    setSaving(true);
    try {
      await api.createSeal({
        file: srcBlob,
        filename: srcFilename,
        name: name.trim(),
        entity_name: entityName.trim(),
        seal_type: sealType,
        width_mm: widthMm,
        height_mm: heightMm,
        threshold,
        gain,
        color_mode: colorMode,
        force_extract: true,
      });
      await onRefresh();
      showToast(`已加密入库电子章「${name.trim()}」`, 'success');
      setShowModal(false);
      resetModalState();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : '保存印章失败，请重试');
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleStatus(seal: SealItem, nextActive: boolean) {
    if (togglingId) return;
    const next = nextActive ? 'active' : 'frozen';
    setTogglingId(seal.id);
    try {
      await api.updateSealStatus(seal.id, next);
      await onRefresh();
      showToast(next === 'active' ? `已启用「${seal.name}」` : `已冻结「${seal.name}」，盖章工作台将不可选用`, 'info');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '切换印章状态失败', 'error');
    } finally {
      setTogglingId(null);
    }
  }

  const activeCount = seals.filter(s => s.status === 'active').length;
  const frozenCount = seals.filter(s => s.status !== 'active').length;
  const filteredSeals = seals.filter(s => {
    if (statusFilter === 'active') return s.status === 'active';
    if (statusFilter === 'frozen') return s.status !== 'active';
    return true;
  });

  const inputClass =
    'w-full px-3 py-2 sm:py-1.5 rounded-lg border border-slate-200 bg-white text-base sm:text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 transition';

  return (
    <div className="flex-1 p-3.5 sm:p-6 max-w-7xl w-full mx-auto space-y-4 sm:space-y-5">
      {/* 页头 */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-base sm:text-lg font-semibold text-slate-900 tracking-tight">企业电子章资产库</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            高清印章原图采用租户独立密钥 AES-256-GCM 加密存储，列表仅展示防盗水印预览并严格锁定物理毫米尺寸。
          </p>
        </div>
        {canManage && (
          <button
            type="button"
            onClick={() => {
              resetModalState();
              setEntityName(tenantName);
              setShowModal(true);
            }}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2.5 sm:py-2 rounded-xl bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white text-xs font-semibold shadow-sm shadow-blue-600/20 transition shrink-0"
          >
            <Plus className="w-4 h-4" />
            新增电子章 / 智能抠图
          </button>
        )}
      </div>

      {/* 状态过滤条 */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 bg-white border border-slate-200/90 rounded-2xl p-2.5 sm:p-3 shadow-sm shadow-slate-900/[0.02]">
        <div className="flex items-center gap-1 bg-slate-100/90 p-1 rounded-xl text-xs font-medium overflow-x-auto no-scrollbar">
          {(
            [
              { key: 'all', label: '全部印章', count: seals.length },
              { key: 'active', label: '已启用', count: activeCount },
              { key: 'frozen', label: '已冻结', count: frozenCount },
            ] as const
          ).map(t => {
            const active = statusFilter === t.key;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setStatusFilter(t.key)}
                className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg whitespace-nowrap transition-all ${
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

        <div className="hidden sm:inline-flex items-center gap-1.5 text-[11px] text-slate-500 px-2">
          <Lock className="w-3.5 h-3.5 text-emerald-600" />
          <span>支持随时冻结停用，已签发历史合同不受影响</span>
        </div>
      </div>

      {/* 印章卡片网格 */}
      {filteredSeals.length > 0 ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 sm:gap-4">
          {filteredSeals.map(seal => {
            const isActive = seal.status === 'active';
            const typeMeta = SEAL_TYPE_META[seal.seal_type] || {
              label: '电子章',
              badgeClass: 'bg-slate-100 text-slate-600 border-slate-200',
            };
            const isBusy = togglingId === seal.id;

            return (
              <div
                key={seal.id}
                className={`bg-white border rounded-2xl p-3.5 sm:p-4 flex flex-col justify-between gap-3 transition-all shadow-sm shadow-slate-900/[0.02] ${
                  isActive ? 'border-slate-200/90 hover:border-blue-300/80 hover:shadow-md' : 'border-slate-200/70 bg-slate-50/40'
                }`}
              >
                {/* 头部：名称 + 类型 + 启用开关 */}
                <div className="flex items-start justify-between gap-2.5">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className={`font-semibold text-sm truncate ${isActive ? 'text-slate-900' : 'text-slate-500'}`}>
                        {seal.name}
                      </span>
                      <span
                        className={`px-1.5 py-0.2 rounded border text-[10px] font-medium whitespace-nowrap shrink-0 ${typeMeta.badgeClass}`}
                      >
                        {typeMeta.label}
                      </span>
                    </div>
                    <div className="text-xs text-slate-400 truncate mt-0.5" title={seal.entity_name}>
                      {seal.entity_name}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0 pt-0.5">
                    <span className={`text-[11px] font-medium ${isActive ? 'text-emerald-700' : 'text-slate-400'}`}>
                      {isActive ? '启用' : '冻结'}
                    </span>
                    {canManage && (
                      <ToggleSwitch
                        size="sm"
                        checked={isActive}
                        disabled={isBusy}
                        onChange={next => handleToggleStatus(seal, next)}
                        ariaLabel={`${isActive ? '冻结' : '启用'}${seal.name}`}
                      />
                    )}
                  </div>
                </div>

                {/* 预览区：手机端高度更紧凑便于浏览，桌面充足留白 */}
                <div className="relative rounded-xl border border-slate-200/80 checkerboard h-32 sm:h-44 flex items-center justify-center overflow-hidden p-4 sm:p-6">
                  <img
                    src={api.sealImageUrl(seal.id, false)}
                    alt={seal.name}
                    className={`max-h-24 sm:max-h-28 max-w-[78%] object-contain transition ${
                      isActive ? '' : 'opacity-55 grayscale-[40%]'
                    }`}
                  />
                  {!isActive && (
                    <span className="absolute top-2 right-2 px-2 py-0.5 rounded-md bg-slate-800/75 text-white text-[10px] font-medium">
                      已冻结停用
                    </span>
                  )}
                </div>

                {/* 底部信息与用印授权入口 */}
                <div className="space-y-2 pt-2 border-t border-slate-100 text-xs text-slate-500">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5">
                      <Lock className="w-3 h-3 text-emerald-600" />
                      <span className="text-[11px] text-slate-400">加密锁定</span>
                      <strong className="font-mono text-slate-800">
                        {seal.width_mm}×{seal.height_mm}mm
                      </strong>
                    </span>
                    <span className="font-mono text-[11px] text-slate-500">用印 {seal.usage_count} 次</span>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-100/80">
                    {canManage ? (
                      <>
                        <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                          <Users className="w-3 h-3 text-slate-400" />
                          已授权 <strong className="font-mono text-slate-700">{seal.authorized_member_count}</strong> 位经办人
                        </span>
                        <button
                          type="button"
                          onClick={() => setAuthSeal(seal)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-blue-200 bg-blue-50/70 hover:bg-blue-100 text-blue-700 text-[11px] font-semibold transition"
                        >
                          <KeyRound className="w-3 h-3" />
                          授权管理
                        </button>
                      </>
                    ) : seal.can_use ? (
                      <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 font-medium">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        您已获授权使用该公章
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[11px] text-amber-600">
                        <Lock className="w-3 h-3" />
                        未授权使用（请联系管理员开通）
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="bg-white border border-slate-200/90 rounded-2xl py-14 text-center space-y-2">
          <div className="text-xs text-slate-500">当前筛选条件下暂无电子章</div>
          {statusFilter !== 'all' && (
            <button
              type="button"
              onClick={() => setStatusFilter('all')}
              className="text-xs text-blue-600 hover:underline font-medium"
            >
              查看全部印章
            </button>
          )}
        </div>
      )}

      {/* 新增电子章 / 实章智能抠图弹窗：max-h-[90dvh] 吸底弹性布局 + 手机端原图/抠图并排对照 */}
      <ModalPortal open={showModal} onClose={closeModal} closeDisabled={saving}>
        <div className="animate-modal bg-white rounded-2xl max-w-2xl w-full max-h-[90dvh] flex flex-col shadow-2xl border border-slate-200/90 overflow-hidden my-auto">
          {/* 固定头部 */}
          <div className="px-5 sm:px-6 py-3.5 sm:py-4 border-b border-slate-100 flex items-start justify-between gap-3 shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-red-50 text-red-600 flex items-center justify-center shrink-0">
                <Shield className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="font-semibold text-sm sm:text-base text-slate-900 leading-tight">
                  新增电子章 · 实章智能抠图
                </h3>
                <p className="text-[11px] sm:text-xs text-slate-500 mt-0.5 line-clamp-1">
                  自动分离白纸阴影、平滑增强红/蓝印泥并外接居中，入库全程加密保护
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={closeModal}
              disabled={saving}
              aria-label="关闭弹窗"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition disabled:opacity-40"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* 独立滚动主体 */}
          <div className="flex-1 overflow-y-auto thin-scrollbar p-4 sm:p-6 space-y-4">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={e => {
                applyImageFile(e.target.files?.[0] || null);
                e.target.value = '';
              }}
            />

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
              <div
                role="button"
                tabIndex={0}
                onClick={() => fileInputRef.current?.click()}
                onKeyDown={e => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                onDragOver={e => {
                  e.preventDefault();
                  setIsDraggingImg(true);
                }}
                onDragLeave={() => setIsDraggingImg(false)}
                onDrop={e => {
                  e.preventDefault();
                  setIsDraggingImg(false);
                  applyImageFile(e.dataTransfer.files?.[0] || null);
                }}
                className={`flex-1 flex items-center gap-2.5 px-3.5 py-2.5 sm:py-2 rounded-xl border border-dashed cursor-pointer transition ${
                  isDraggingImg
                    ? 'border-blue-500 bg-blue-50/70 text-blue-700'
                    : 'border-slate-300 bg-slate-50/70 hover:border-blue-400 hover:bg-blue-50/40 text-slate-700'
                }`}
              >
                <ImagePlus className="w-4 h-4 text-blue-600 shrink-0" />
                <span className="truncate font-medium">
                  {srcBlob ? `已选：${srcFilename}（点击替换）` : '点击上传印章照片 / PNG，或拖入图片'}
                </span>
              </div>

              <button
                type="button"
                disabled={loadingDemo}
                onClick={loadDemoPaper}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 sm:py-2 rounded-xl bg-blue-50 text-blue-700 border border-blue-200/90 hover:bg-blue-100/80 font-medium transition disabled:opacity-50 shrink-0"
              >
                {loadingDemo ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                体验示例白纸实拍红章
              </button>
            </div>

            {/* 原图 vs 透明提取并排对比（手机端同样 2 列同屏直观对照！） */}
            <div className="grid grid-cols-2 gap-2.5 sm:gap-4 text-xs">
              <div className="space-y-1">
                <div className="text-[11px] sm:text-xs text-slate-500 font-medium">原始印章图片</div>
                <div className="h-32 sm:h-44 rounded-xl border border-slate-200/90 bg-slate-50/80 flex items-center justify-center p-2.5 sm:p-4 overflow-hidden">
                  {srcUrl ? (
                    <img src={srcUrl} alt="原始印章图" className="max-h-24 sm:max-h-36 max-w-full object-contain rounded" />
                  ) : (
                    <span className="text-slate-400 text-[11px] text-center px-1">请上传照片或加载示例红章</span>
                  )}
                </div>
              </div>
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] sm:text-xs text-slate-500 font-medium">
                  <span className="truncate">智能抠图结果</span>
                  {extracting && (
                    <span className="inline-flex items-center gap-1 text-[10px] text-blue-600 font-normal shrink-0">
                      <Loader2 className="w-3 h-3 animate-spin" />
                      提取中
                    </span>
                  )}
                </div>
                <div className="relative h-32 sm:h-44 rounded-xl border border-slate-200/90 checkerboard flex items-center justify-center p-3 sm:p-5 overflow-hidden">
                  {extractedDataUrl ? (
                    <img
                      src={extractedDataUrl}
                      alt="透明抠图结果"
                      className={`max-h-24 sm:max-h-32 max-w-[82%] object-contain transition-opacity ${
                        extracting ? 'opacity-50' : 'opacity-100'
                      }`}
                    />
                  ) : (
                    <span className="text-slate-400 text-[11px] text-center px-1">
                      {extracting ? '正在分离通道...' : '上传后自动预览'}
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* 实时抠图参数滑块 */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs bg-slate-50/80 p-3 sm:p-3.5 rounded-xl border border-slate-200/80">
              <div>
                <div className="flex justify-between mb-1">
                  <span className="text-slate-600 font-medium">去底阈值</span>
                  <span className="font-mono text-slate-800">{threshold}</span>
                </div>
                <input
                  type="range"
                  min={15}
                  max={85}
                  value={threshold}
                  onChange={e => setThreshold(Number(e.target.value))}
                  className="w-full accent-blue-600 cursor-pointer"
                />
              </div>
              <div>
                <div className="flex justify-between mb-1">
                  <span className="text-slate-600 font-medium">印泥浓度增益</span>
                  <span className="font-mono text-slate-800">{gain.toFixed(2)}x</span>
                </div>
                <input
                  type="range"
                  min={100}
                  max={220}
                  value={Math.round(gain * 100)}
                  onChange={e => setGain(Number(e.target.value) / 100)}
                  className="w-full accent-blue-600 cursor-pointer"
                />
              </div>
              <div>
                <div className="text-slate-600 font-medium mb-1">印油色彩通道</div>
                <div className="grid grid-cols-2 gap-1 bg-white p-0.5 rounded-lg border border-slate-200">
                  <button
                    type="button"
                    onClick={() => setColorMode('red')}
                    className={`py-1.5 sm:py-1 rounded-md text-[11px] font-medium transition ${
                      colorMode === 'red' ? 'bg-red-600 text-white' : 'text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    红色印章
                  </button>
                  <button
                    type="button"
                    onClick={() => setColorMode('blue')}
                    className={`py-1.5 sm:py-1 rounded-md text-[11px] font-medium transition ${
                      colorMode === 'blue' ? 'bg-blue-600 text-white' : 'text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    蓝色印章
                  </button>
                </div>
              </div>
            </div>

            {/* 印章元信息与国标尺寸表单 */}
            <form id="create-seal-form" onSubmit={handleSaveSeal} className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    印章名称 <span className="text-red-500">*</span>
                  </label>
                  <input required value={name} onChange={e => setName(e.target.value)} className={inputClass} />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">印章类别</label>
                  <select
                    value={sealType}
                    onChange={e => {
                      const nextType = e.target.value;
                      setSealType(nextType);
                      if (nextType === 'finance') {
                        setWidthMm(45);
                        setHeightMm(30);
                      } else if (nextType === 'legal_person') {
                        setWidthMm(18);
                        setHeightMm(18);
                      } else {
                        setWidthMm(42);
                        setHeightMm(42);
                      }
                    }}
                    className={inputClass}
                  >
                    <option value="contract">合同专用章</option>
                    <option value="official">公司公章</option>
                    <option value="finance">财务专用章</option>
                    <option value="legal_person">法人名章</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-700 mb-1">
                    归属企业 / 姓名（用于智能定位匹配） <span className="text-red-500">*</span>
                  </label>
                  <input required value={entityName} onChange={e => setEntityName(e.target.value)} className={inputClass} />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">国标物理尺寸 (mm)</label>
                  <div className="flex items-center gap-1">
                    <input
                      type="number"
                      min={12}
                      max={70}
                      value={widthMm}
                      onChange={e => setWidthMm(Number(e.target.value))}
                      className={`${inputClass} font-mono text-center`}
                    />
                    <span className="text-slate-400">×</span>
                    <input
                      type="number"
                      min={12}
                      max={70}
                      value={heightMm}
                      onChange={e => setHeightMm(Number(e.target.value))}
                      className={`${inputClass} font-mono text-center`}
                    />
                  </div>
                </div>
              </div>

              {/* 国标尺寸快捷预设 */}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-slate-400">快捷国标规格：</span>
                {SIZE_PRESETS.map(p => {
                  const matched = widthMm === p.w && heightMm === p.h;
                  return (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => {
                        setWidthMm(p.w);
                        setHeightMm(p.h);
                        setSealType(p.type);
                      }}
                      className={`px-2 py-1 sm:py-0.5 rounded-md border text-[11px] transition ${
                        matched
                          ? 'bg-blue-50 border-blue-300 text-blue-700 font-medium'
                          : 'bg-white border-slate-200 text-slate-600 hover:border-blue-300'
                      }`}
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>

              {formError && (
                <div className="flex items-start gap-2 px-3 py-2.5 rounded-lg bg-red-50 text-red-700 border border-red-200/80 text-xs">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{formError}</span>
                </div>
              )}
            </form>
          </div>

          {/* 固定吸底提交栏 */}
          <div className="px-5 sm:px-6 py-3.5 bg-slate-50/80 border-t border-slate-100 flex items-center justify-end gap-2 shrink-0 pb-safe">
            <button
              type="button"
              disabled={saving}
              onClick={closeModal}
              className="px-4 py-2 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50 transition disabled:opacity-50"
            >
              取消
            </button>
            <button
              type="submit"
              form="create-seal-form"
              disabled={saving || !srcBlob}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-sm transition disabled:opacity-50"
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Lock className="w-3.5 h-3.5" />}
              {saving ? '正在加密入库...' : '加密入库电子章'}
            </button>
          </div>
        </div>
      </ModalPortal>

      {/* 公章授权管理弹窗 */}
      <SealAuthModal
        open={Boolean(authSeal)}
        seal={authSeal}
        onClose={() => setAuthSeal(null)}
        onSaved={onRefresh}
        onGoAddMember={onGoEnterpriseMembers}
      />
    </div>
  );
};
