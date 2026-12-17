import React, { memo, useCallback, useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Dices,
  Download,
  FileCheck2,
  FileText,
  FileUp,
  Layers,
  Loader2,
  Maximize2,
  Plus,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Stamp,
  Trash2,
  UploadCloud,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { api, resolveApiUrl } from '../api/client';
import type { ContractItem, PlacedStamp, SealItem, SeamConfig, StampResultResp } from '../types/api';
import { UploadContractDialog } from './contracts/UploadContractDialog';
import {
  CONTRACT_ACCEPT,
  extractDroppedFile,
  isFileDragEvent,
  setSafeCopyDropEffect,
} from './contracts/contractData';
import { PdfPageCanvas, SEAL_DRAG_MIME } from './PdfPageCanvas';
import { BottomSheet, ConfirmDialog, ModalPortal, ToggleSwitch, useToast } from './ui/Feedback';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface PdfThumbProps {
  pdfDoc: PDFDocumentProxy | null;
  pageNumber: number;
}

const PdfThumbnail: React.FC<PdfThumbProps> = memo(({ pdfDoc, pageNumber }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [rendered, setRendered] = useState(false);

  useEffect(() => {
    setRendered(false);
    if (!pdfDoc) return;
    let cancelled = false;
    let renderTask: { cancel: () => void; promise: Promise<void> } | null = null;

    async function draw() {
      try {
        const page = await pdfDoc!.getPage(pageNumber);
        if (cancelled) return;
        const base = page.getViewport({ scale: 1 });
        const targetW = 104;
        const scale = targetW / base.width;
        const viewport = page.getViewport({ scale });
        const canvas = canvasRef.current;
        if (!canvas) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.round(viewport.width)}px`;
        canvas.style.height = `${Math.round(viewport.height)}px`;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        renderTask = page.render({ canvasContext: ctx, viewport }) as unknown as {
          cancel: () => void;
          promise: Promise<void>;
        };
        await renderTask.promise;
        if (!cancelled) setRendered(true);
      } catch {
        // cancelled
      }
    }

    draw();
    return () => {
      cancelled = true;
      if (renderTask) {
        try {
          renderTask.cancel();
        } catch {
          // ignore
        }
      }
    };
  }, [pdfDoc, pageNumber]);

  return (
    <div className="w-full h-full flex items-center justify-center bg-white">
      <canvas
        ref={canvasRef}
        className={`block max-w-full max-h-full object-contain transition-opacity ${rendered ? 'opacity-100' : 'opacity-0'}`}
      />
      {!rendered && (
        <div className="absolute inset-2 space-y-1.5 opacity-35 pointer-events-none">
          <div className="h-1.5 w-2/3 bg-slate-400 rounded" />
          <div className="h-1 w-full bg-slate-300 rounded" />
          <div className="h-1 w-4/5 bg-slate-300 rounded" />
          <div className="h-1 w-3/4 bg-slate-300 rounded" />
        </div>
      )}
    </div>
  );
});

type MobileSheet = null | 'seals' | 'settings' | 'pages' | 'contracts';

interface Props {
  contract: ContractItem | null;
  contracts: ContractItem[];
  stampedCount: number;
  seals: SealItem[];
  userRole: string;
  onSelectContract: (contractId: string) => void;
  onUploadedContract: (contract: ContractItem) => void;
  onRefreshWorkspace: () => Promise<void>;
  onAdvanceAfterSign: (signedContractId: string) => void;
  onGoContracts: () => void;
  onGoSeals: () => void;
  onGoAudit: () => void;
  onSignedSuccess: () => Promise<void>;
}

export const StampStudio: React.FC<Props> = ({
  contract,
  contracts,
  stampedCount,
  seals,
  userRole,
  onSelectContract,
  onUploadedContract,
  onRefreshWorkspace,
  onAdvanceAfterSign,
  onGoContracts,
  onGoSeals,
  onGoAudit,
  onSignedSuccess,
}) => {
  const { showToast } = useToast();
  const isViewer = userRole === 'viewer';
  const hasEnabledEnterpriseSeals = seals.some(s => s.status === 'active');
  const activeSeals = seals.filter(s => s.status === 'active' && s.can_use);
  const primarySeal = activeSeals.find(s => s.seal_type === 'contract') || activeSeals[0] || null;
  const autoLocatedKeyRef = useRef<string | null>(null);
  const canvasScrollRef = useRef<HTMLDivElement | null>(null);
  const contractMenuRef = useRef<HTMLDivElement | null>(null);
  const mobileZoomRef = useRef<HTMLDivElement | null>(null);
  const programmaticScrollUntilRef = useRef(0);
  const pageWidthPtRef = useRef(595);

  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [loadingPdf, setLoadingPdf] = useState(false);
  const [pdfError, setPdfError] = useState('');
  const [zoom, setZoom] = useState(0.9);
  const [currentPage, setCurrentPage] = useState(1);

  const [stamps, setStamps] = useState<PlacedStamp[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [seam, setSeam] = useState<SeamConfig>({
    enabled: true,
    seal_id: activeSeals[0]?.id || '',
    side: 'right',
    y_ratio: 0.5,
    bleed_mm: 0.5,
    skip_first_page: false,
    group_size: 12,
  });
  const [outputMode, setOutputMode] = useState<'flattened_image' | 'vector_overlay'>('flattened_image');
  const [locateHint, setLocateHint] = useState('');
  const [locating, setLocating] = useState(false);
  const [showSeamModal, setShowSeamModal] = useState(false);
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [contractMenuOpen, setContractMenuOpen] = useState(false);
  const [mobileZoomOpen, setMobileZoomOpen] = useState(false);
  const [mobileSheet, setMobileSheet] = useState<MobileSheet>(null);
  const [copiedSha, setCopiedSha] = useState(false);

  const [signing, setSigning] = useState(false);
  const [signResult, setSignResult] = useState<StampResultResp | null>(null);
  const [showUpload, setShowUpload] = useState(false);
  const [droppedFile, setDroppedFile] = useState<File | null>(null);
  const [emptyDragging, setEmptyDragging] = useState(false);
  const emptyDragDepthRef = useRef(0);
  const emptyFileInputRef = useRef<HTMLInputElement | null>(null);

  // 同步骑缝默认印章（若当前用户无可用印章则清空骑缝用印）
  useEffect(() => {
    if (activeSeals.length === 0) {
      setSeam(prev => (prev.seal_id ? { ...prev, seal_id: '', enabled: false } : prev));
      return;
    }
    if (!activeSeals.some(s => s.id === seam.seal_id)) {
      const preferred = activeSeals.find(s => s.seal_type !== 'legal_person') || activeSeals[0];
      setSeam(prev => ({ ...prev, seal_id: preferred.id }));
    }
  }, [seals]);

  // 点击外部关闭桌面合同菜单与移动缩放浮层
  useEffect(() => {
    if (!contractMenuOpen && !mobileZoomOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (contractMenuOpen && contractMenuRef.current && !contractMenuRef.current.contains(e.target as Node)) {
        setContractMenuOpen(false);
      }
      if (mobileZoomOpen && mobileZoomRef.current && !mobileZoomRef.current.contains(e.target as Node)) {
        setMobileZoomOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setContractMenuOpen(false);
        setMobileZoomOpen(false);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [contractMenuOpen, mobileZoomOpen]);

  // 键盘微调已选中印章位置与删除
  useEffect(() => {
    if (!selectedId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }
      if (showSeamModal || signResult || showClearConfirm || mobileSheet || showUpload) return;

      if (e.key === 'Escape') {
        setSelectedId(null);
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        setStamps(prev => prev.filter(s => s.localId !== selectedId));
        setSelectedId(null);
        return;
      }

      const step = e.shiftKey ? 0.015 : 0.004;
      let dx = 0;
      let dy = 0;
      if (e.key === 'ArrowLeft') dx = -step;
      else if (e.key === 'ArrowRight') dx = step;
      else if (e.key === 'ArrowUp') dy = -step;
      else if (e.key === 'ArrowDown') dy = step;
      else return;

      e.preventDefault();
      setStamps(prev =>
        prev.map(s =>
          s.localId === selectedId
            ? {
                ...s,
                cx_ratio: Number(Math.max(0.05, Math.min(0.95, s.cx_ratio + dx)).toFixed(4)),
                cy_ratio: Number(Math.max(0.04, Math.min(0.96, s.cy_ratio + dy)).toFixed(4)),
              }
            : s
        )
      );
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedId, showSeamModal, signResult, showClearConfirm, mobileSheet, showUpload]);

  const convertedFile =
    contract?.files.find(f => f.id === contract.converted_file_id) ||
    contract?.files.find(f => f.stage === 'converted_pdf');
  const stampedFile =
    contract?.files.find(f => f.id === contract.stamped_file_id) ||
    contract?.files.find(f => f.stage === 'stamped_pdf');

  // 加载合同定版 PDF
  useEffect(() => {
    let destroyed = false;
    autoLocatedKeyRef.current = null;
    setStamps([]);
    setSelectedId(null);
    setLocateHint('');
    setSignResult(null);

    if (!convertedFile) {
      setPdfDoc(null);
      return;
    }

    async function loadPdf() {
      setLoadingPdf(true);
      setPdfError('');
      try {
        const resp = await fetch(resolveApiUrl(`${convertedFile!.download_url}&inline=1`));
        if (!resp.ok) throw new Error(`拉取定版 PDF 失败 (${resp.status})`);
        const buf = await resp.arrayBuffer();
        const doc = await pdfjsLib.getDocument({ data: buf }).promise;
        if (destroyed) {
          await doc.destroy();
          return;
        }
        setPdfDoc(doc);
        setCurrentPage(1);
      } catch (err) {
        if (!destroyed) setPdfError(err instanceof Error ? err.message : 'PDF 加载失败');
      } finally {
        if (!destroyed) setLoadingPdf(false);
      }
    }

    loadPdf();
    return () => {
      destroyed = true;
    };
  }, [convertedFile?.id]);

  // 滚动 PDF 画布时自动联动高亮当前可见页
  useEffect(() => {
    const root = canvasScrollRef.current;
    if (!root || !pdfDoc) return;

    const ratios = new Map<number, number>();
    const observer = new IntersectionObserver(
      entries => {
        for (const entry of entries) {
          const p = Number((entry.target as HTMLElement).dataset.pageNumber);
          if (p) ratios.set(p, entry.intersectionRatio);
        }
        if (Date.now() < programmaticScrollUntilRef.current) return;
        let bestPage = 0;
        let bestRatio = 0;
        ratios.forEach((ratio, p) => {
          if (ratio > bestRatio) {
            bestRatio = ratio;
            bestPage = p;
          }
        });
        if (bestPage > 0 && bestRatio > 0.15) {
          setCurrentPage(bestPage);
        }
      },
      { root, threshold: [0, 0.2, 0.4, 0.6, 0.8, 1] }
    );

    const nodes = root.querySelectorAll('[data-page-number]');
    nodes.forEach(node => observer.observe(node));
    return () => observer.disconnect();
  }, [pdfDoc, zoom]);

  const scrollToPage = useCallback((p: number) => {
    setCurrentPage(p);
    programmaticScrollUntilRef.current = Date.now() + 700;
    const el = document.getElementById(`pdf-page-wrap-${p}`);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, []);

  // 定版 PDF 加载完成后，自动调用规则引擎预放正章（每份合同仅自动执行一次）
  useEffect(() => {
    if (!contract || !convertedFile || !pdfDoc || !primarySeal) return;
    const key = `${contract.id}:${convertedFile.id}`;
    if (autoLocatedKeyRef.current === key) return;

    let cancelled = false;
    api
      .suggestPosition(contract.id, primarySeal.id)
      .then(res => {
        if (cancelled) return;
        autoLocatedKeyRef.current = key;
        if (res.matched) {
          const localId = `st_auto_${Date.now()}`;
          setStamps(prev =>
            prev.length > 0
              ? prev
              : [
                  {
                    localId,
                    seal_id: primarySeal.id,
                    page: res.page,
                    cx_ratio: res.cx_ratio,
                    cy_ratio: res.cy_ratio,
                    angle_deg: res.angle_deg,
                  },
                ]
          );
          setSelectedId(prev => prev ?? localId);
          setLocateHint(
            `已智能预放「${primarySeal.name}」至第 ${res.page} 页${res.matched_text ? `（匹配「${res.matched_text}」）` : ''}，可直接拖拽微调`
          );
          setTimeout(() => scrollToPage(res.page), 160);
        } else {
          setLocateHint(`未识别到固定落章锚点，可点击印章落至当前页并拖拽微调`);
        }
      })
      .catch(() => {
        // 自动预放失败不打断手动操作
      });

    return () => {
      cancelled = true;
    };
  }, [contract?.id, convertedFile?.id, pdfDoc, primarySeal?.id, scrollToPage]);

  const fitZoomToContainer = useCallback((pageW: number) => {
    const container = canvasScrollRef.current;
    if (!container || container.clientWidth <= 0) return;
    const padding = container.clientWidth < 640 ? 24 : 72;
    const usableW = Math.max(260, container.clientWidth - padding);
    const ideal = Math.max(0.45, Math.min(1.4, Number((usableW / pageW).toFixed(2))));
    return ideal;
  }, []);

  const handlePageWidthReady = useCallback(
    (w: number) => {
      pageWidthPtRef.current = w;
      const container = canvasScrollRef.current;
      if (container && container.clientWidth > 0 && container.clientWidth < w * 0.9 + 44) {
        const fitted = fitZoomToContainer(w);
        if (fitted) setZoom(Math.min(0.9, fitted));
      }
    },
    [fitZoomToContainer]
  );

  const handleFitWidth = useCallback(() => {
    const fitted = fitZoomToContainer(pageWidthPtRef.current);
    if (fitted) setZoom(fitted);
  }, [fitZoomToContainer]);

  function openUploadDialog(file: File | null = null) {
    setDroppedFile(file);
    setShowUpload(true);
  }

  function handleEmptyDragEnter(e: React.DragEvent) {
    if (isViewer || !isFileDragEvent(e.dataTransfer)) return;
    e.preventDefault();
    e.stopPropagation();
    emptyDragDepthRef.current += 1;
    setEmptyDragging(true);
  }

  function handleEmptyDragOver(e: React.DragEvent) {
    if (isViewer || !isFileDragEvent(e.dataTransfer)) return;
    e.preventDefault();
    e.stopPropagation();
    setSafeCopyDropEffect(e.dataTransfer);
  }

  function handleEmptyDragLeave(e: React.DragEvent) {
    if (isViewer || !isFileDragEvent(e.dataTransfer)) return;
    e.preventDefault();
    e.stopPropagation();
    emptyDragDepthRef.current = Math.max(0, emptyDragDepthRef.current - 1);
    if (emptyDragDepthRef.current === 0) setEmptyDragging(false);
  }

  function handleEmptyDrop(e: React.DragEvent) {
    if (isViewer || !isFileDragEvent(e.dataTransfer)) return;
    e.preventDefault();
    e.stopPropagation();
    emptyDragDepthRef.current = 0;
    setEmptyDragging(false);
    const file = extractDroppedFile(e.dataTransfer);
    if (file) {
      openUploadDialog(file);
    } else {
      showToast('未能读取拖入的文件，请先保存到本地后再上传或点击选择合同文件', 'warning');
    }
  }

  const uploadDialog = showUpload ? (
    <UploadContractDialog
      initialFile={droppedFile}
      onClose={() => {
        setShowUpload(false);
        setDroppedFile(null);
      }}
      onRefresh={onRefreshWorkspace}
      onOpenStudio={created => {
        setShowUpload(false);
        setDroppedFile(null);
        onUploadedContract(created);
      }}
    />
  ) : null;

  if (!contract) {
    return (
      <div
        className="flex-1 min-h-0 overflow-y-auto flex p-4 sm:p-8"
        onDragEnter={handleEmptyDragEnter}
        onDragOver={handleEmptyDragOver}
        onDragLeave={handleEmptyDragLeave}
        onDrop={handleEmptyDrop}
      >
        {isViewer ? (
          <div className="m-auto w-full max-w-md rounded-2xl bg-white border border-slate-200/90 shadow-sm p-6 sm:p-8 text-center space-y-4">
            <div className="mx-auto w-12 h-12 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center">
              <FileText className="w-6 h-6" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-slate-900 font-semibold text-base">当前暂无待盖章合同</h2>
              <p className="text-xs text-slate-500 leading-relaxed">
                您当前角色为只读审计员，可在合同台账中查看历史合同或下载已签发成品
              </p>
            </div>
            <button
              type="button"
              onClick={onGoContracts}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-sm transition"
            >
              前往合同台账{stampedCount > 0 ? `（${stampedCount} 份已签发）` : ''}
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          <div className="m-auto w-full max-w-xl rounded-2xl bg-white border border-slate-200/90 shadow-sm p-6 sm:p-8 space-y-6">
            <div className="text-center space-y-1.5">
              <div className="mx-auto w-12 h-12 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center mb-3">
                <FileUp className="w-6 h-6" />
              </div>
              <h2 className="text-slate-900 font-semibold text-lg tracking-tight">
                {stampedCount > 0 ? '当前暂无待盖章合同' : '上传合同，开始在线盖章'}
              </h2>
              <p className="text-xs sm:text-sm text-slate-500">
                上传新的 Word 或 PDF 合同，系统自动定版并智能识别盖章位置
              </p>
            </div>

            <input
              ref={emptyFileInputRef}
              type="file"
              accept={CONTRACT_ACCEPT}
              onChange={e => {
                const f = e.target.files?.[0] || null;
                if (f) openUploadDialog(f);
                e.target.value = '';
              }}
              className="hidden"
            />

            <div
              role="button"
              tabIndex={0}
              onClick={() => emptyFileInputRef.current?.click()}
              onKeyDown={e => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  emptyFileInputRef.current?.click();
                }
              }}
              className={`group rounded-2xl border-2 border-dashed px-6 py-9 sm:py-11 flex flex-col items-center justify-center text-center transition-all cursor-pointer select-none ${
                emptyDragging
                  ? 'border-blue-500 bg-blue-50/80 ring-4 ring-blue-500/10'
                  : 'border-slate-200 bg-slate-50/70 hover:border-blue-400 hover:bg-blue-50/40'
              }`}
            >
              <div
                className={`w-12 h-12 rounded-full flex items-center justify-center mb-3 transition-colors ${
                  emptyDragging
                    ? 'bg-blue-100 text-blue-600'
                    : 'bg-white text-slate-400 border border-slate-200/80 shadow-sm group-hover:text-blue-600 group-hover:border-blue-200'
                }`}
              >
                <UploadCloud className="w-6 h-6" />
              </div>
              <p className="text-sm font-medium text-slate-800">
                {emptyDragging ? (
                  <span className="text-blue-600">松开鼠标即可上传新合同</span>
                ) : (
                  <>
                    <span className="text-blue-600 group-hover:underline">点击选择合同文件</span>
                    <span className="text-slate-500 font-normal">，或将文件拖到此处</span>
                  </>
                )}
              </p>
              <div className="flex items-center gap-1.5 mt-2.5">
                <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-600 border border-blue-100 text-[11px] font-medium font-mono">
                  DOC
                </span>
                <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-600 border border-blue-100 text-[11px] font-medium font-mono">
                  DOCX
                </span>
                <span className="px-2 py-0.5 rounded bg-red-50 text-red-600 border border-red-100 text-[11px] font-medium font-mono">
                  PDF
                </span>
                <span className="text-[11px] text-slate-400 ml-0.5">最大 30MB · 支持多页骑缝签发</span>
              </div>
            </div>

            {activeSeals.length === 0 && (
              <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-amber-50/80 border border-amber-200/80 text-xs text-amber-900">
                <div className="flex items-center gap-2 min-w-0">
                  <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                  <span className="leading-relaxed">
                    {hasEnabledEnterpriseSeals
                      ? '您当前尚未获得公章使用授权，上传后需联系管理员授章方可签发。'
                      : '企业尚未配置可用电子印章，建议同步前往电子章库新增或启用印章。'}
                  </span>
                </div>
                {!hasEnabledEnterpriseSeals && (
                  <button
                    type="button"
                    onClick={onGoSeals}
                    className="shrink-0 font-semibold text-amber-700 hover:text-amber-800 hover:underline"
                  >
                    去配置
                  </button>
                )}
              </div>
            )}

            <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-1">
              <button
                type="button"
                onClick={() => openUploadDialog(null)}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-semibold shadow-sm shadow-blue-600/20 transition"
              >
                <FileUp className="w-4 h-4" />
                上传新合同
              </button>
              <button
                type="button"
                onClick={onGoContracts}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-blue-600 transition"
              >
                {stampedCount > 0 ? `查看已签发合同（${stampedCount} 份）` : '前往合同台账'}
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
        {uploadDialog}
      </div>
    );
  }

  const totalPages = pdfDoc?.numPages || contract.page_count || 1;
  const selectedStamp = stamps.find(s => s.localId === selectedId) || null;
  const selectedSeal = selectedStamp ? seals.find(s => s.id === selectedStamp.seal_id) : null;
  const activeSeamPagesCount = Array.from({ length: totalPages }, (_, i) => i + 1).filter(
    p => !(seam.skip_first_page && p === 1)
  ).length;
  const seamEffective = seam.enabled && Boolean(seam.seal_id) && activeSeamPagesCount >= 2;
  const clampAngle = (a: number) => Math.max(-45, Math.min(45, a));

  function addStampAt(sealId: string, page: number, cx = 0.62, cy = 0.28) {
    const localId = `st_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`;
    const jitter = Math.floor(Math.random() * 11) - 5;
    setStamps(prev => [
      ...prev,
      { localId, seal_id: sealId, page, cx_ratio: cx, cy_ratio: cy, angle_deg: jitter },
    ]);
    setSelectedId(localId);
    setCurrentPage(page);
  }

  function addStamp(sealId: string, fromMobileSheet = false) {
    const offset = (stamps.filter(s => s.page === currentPage).length % 4) * 0.04;
    addStampAt(sealId, currentPage, Math.min(0.82, 0.62 - offset), Math.min(0.82, 0.32 + offset));
    if (fromMobileSheet) {
      setMobileSheet(null);
      const sealName = seals.find(s => s.id === sealId)?.name || '印章';
      showToast(`已将「${sealName}」盖至第 ${currentPage} 页，可拖动调整位置`, 'info', 2200);
    }
  }

  async function handleAutoLocate() {
    if (!contract || !primarySeal || locating) return;
    setLocating(true);
    try {
      const res = await api.suggestPosition(contract.id, primarySeal.id);
      const localId = `st_auto_${Date.now()}`;
      setStamps(prev => [
        ...prev.filter(s => !(s.page === res.page && s.seal_id === primarySeal.id)),
        {
          localId,
          seal_id: primarySeal.id,
          page: res.page,
          cx_ratio: res.cx_ratio,
          cy_ratio: res.cy_ratio,
          angle_deg: res.angle_deg,
        },
      ]);
      setSelectedId(localId);
      setLocateHint(
        `已智能定位至第 ${res.page} 页（${res.elapsed_ms}ms）：${res.reason}${res.matched_text ? `（「${res.matched_text}」）` : ''}`
      );
      setTimeout(() => scrollToPage(res.page), 80);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '自动定位落章失败', 'error');
    } finally {
      setLocating(false);
    }
  }

  async function handleSubmitSign() {
    if (!contract) return;
    if (stamps.length === 0 && !seamEffective) {
      showToast('请至少放置一枚正章或开启有效的骑缝章后再签发', 'warning');
      return;
    }
    setSigning(true);
    try {
      const res = await api.stampContract(contract.id, stamps, seam, outputMode);
      setSignResult(res);
      setCopiedSha(false);
      await onSignedSuccess();
      showToast('合同已盖章签发，审计存证已写入', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '盖章签发失败，请重试', 'error');
    } finally {
      setSigning(false);
    }
  }

  function handleCloseSignResult(nextAction?: 'audit' | 'upload') {
    const signedId = signResult?.contract_id;
    setSignResult(null);
    if (signedId) {
      onAdvanceAfterSign(signedId);
    }
    if (nextAction === 'audit') {
      onGoAudit();
    } else if (nextAction === 'upload') {
      openUploadDialog(null);
    }
  }

  function triggerDownload(url: string, filename?: string) {
    const a = document.createElement('a');
    a.href = resolveApiUrl(url);
    if (filename) a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }

  async function copySha(sha: string) {
    try {
      await navigator.clipboard.writeText(sha);
      setCopiedSha(true);
      showToast('SHA-256 指纹已复制到剪贴板', 'success');
      window.setTimeout(() => setCopiedSha(false), 2000);
    } catch {
      showToast('复制失败，请手动选中复制', 'error');
    }
  }

  const pageWidthMm = pageWidthPtRef.current / (72 / 25.4);
  const pageHeightMm = (pageWidthMm * 842) / 595;

  // 复用片段：骑缝章设置面板（桌面右侧栏 + 移动端 BottomSheet 共用）
  const renderSeamSection = () => (
    <section className="p-3 rounded-xl border border-slate-200/90 bg-slate-50/70 space-y-2.5 text-xs">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="font-semibold text-slate-800">多页骑缝章</div>
          <div className="text-[11px] text-slate-400 mt-0.5">按页数自动等分对齐（超 20 页分组循环）</div>
        </div>
        <ToggleSwitch
          checked={seam.enabled}
          onChange={next => setSeam(prev => ({ ...prev, enabled: next }))}
          ariaLabel="开启多页骑缝章"
        />
      </div>

      {seam.enabled && (
        <div className="space-y-2.5 pt-2.5 border-t border-slate-200/80">
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-500">骑缝用印</span>
            <select
              value={seam.seal_id}
              onChange={e => setSeam(prev => ({ ...prev, seal_id: e.target.value }))}
              className="px-2 py-1.5 sm:py-1 rounded-lg border border-slate-200 bg-white text-xs text-slate-800 max-w-[175px] focus:outline-none focus:border-blue-500"
            >
              {activeSeals.map(s => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.width_mm}mm)
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-500">盖章边缘</span>
            <div className="inline-flex rounded-lg border border-slate-200 overflow-hidden bg-white p-0.5">
              <button
                type="button"
                onClick={() => setSeam(prev => ({ ...prev, side: 'right' }))}
                className={`px-3 sm:px-2.5 py-1 sm:py-0.5 rounded-md text-[11px] font-medium transition ${
                  seam.side === 'right' ? 'bg-blue-600 text-white' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                右侧
              </button>
              <button
                type="button"
                onClick={() => setSeam(prev => ({ ...prev, side: 'left' }))}
                className={`px-3 sm:px-2.5 py-1 sm:py-0.5 rounded-md text-[11px] font-medium transition ${
                  seam.side === 'left' ? 'bg-blue-600 text-white' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                左侧
              </button>
            </div>
          </div>

          <div>
            <div className="flex justify-between mb-1 text-[11px]">
              <span className="text-slate-500">纵向位置（全页同步）</span>
              <span className="font-mono font-medium text-slate-700">{Math.round(seam.y_ratio * 100)}%</span>
            </div>
            <input
              type="range"
              min={15}
              max={85}
              value={Math.round(seam.y_ratio * 100)}
              onChange={e => setSeam(prev => ({ ...prev, y_ratio: Number(e.target.value) / 100 }))}
              className="w-full accent-blue-600 cursor-pointer"
            />
          </div>

          <div className="flex items-center justify-between gap-2 pt-0.5">
            <span className="text-slate-500">首页跳过骑缝（封面不盖）</span>
            <ToggleSwitch
              size="sm"
              checked={seam.skip_first_page}
              onChange={next => setSeam(prev => ({ ...prev, skip_first_page: next }))}
              ariaLabel="首页跳过骑缝"
            />
          </div>

          <button
            type="button"
            onClick={() => {
              setMobileSheet(null);
              setShowSeamModal(true);
            }}
            className="w-full inline-flex items-center justify-center gap-1.5 py-2 sm:py-1.5 rounded-lg border border-slate-200 bg-white hover:border-blue-400 hover:text-blue-700 text-slate-700 font-medium transition"
          >
            <Search className="w-3.5 h-3.5" />
            跨页拼合效果检验
          </button>
        </div>
      )}
    </section>
  );

  // 复用片段：签发安全模式
  const renderOutputModeSection = () => (
    <section className="p-3 rounded-xl border border-slate-200/90 bg-slate-50/70 space-y-2 text-xs">
      <div className="font-semibold text-slate-800">PDF 签发安全模式</div>
      <label
        className={`flex items-start gap-2.5 p-2.5 rounded-xl border cursor-pointer transition ${
          outputMode === 'flattened_image'
            ? 'border-blue-500 bg-blue-50/50 ring-1 ring-blue-500/20'
            : 'border-slate-200 bg-white hover:border-slate-300'
        }`}
      >
        <input
          type="radio"
          checked={outputMode === 'flattened_image'}
          onChange={() => setOutputMode('flattened_image')}
          className="mt-0.5 accent-blue-600"
        />
        <div>
          <div className="font-medium text-slate-800 flex items-center gap-1.5">
            <span>防篡改图像合成</span>
            <span className="px-1.5 py-0.2 rounded bg-blue-100 text-blue-700 text-[10px] font-medium">推荐</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">整页像素融合，防止抠取红章或二次改写条款</div>
        </div>
      </label>

      <label
        className={`flex items-start gap-2.5 p-2.5 rounded-xl border cursor-pointer transition ${
          outputMode === 'vector_overlay'
            ? 'border-blue-500 bg-blue-50/50 ring-1 ring-blue-500/20'
            : 'border-slate-200 bg-white hover:border-slate-300'
        }`}
      >
        <input
          type="radio"
          checked={outputMode === 'vector_overlay'}
          onChange={() => setOutputMode('vector_overlay')}
          className="mt-0.5 accent-blue-600"
        />
        <div>
          <div className="font-medium text-slate-800">保留可选中文字层</div>
          <div className="text-[11px] text-slate-500 mt-0.5">正片叠底叠加印章，便于全文复制检索且体积更小</div>
        </div>
      </label>
    </section>
  );

  return (
    <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
      {/* 移动端超紧凑单行工具栏（高约 44px，彻底消除 3 行折行） */}
      <div className="flex lg:hidden items-center justify-between gap-2 h-11 px-2.5 bg-white border-b border-slate-200/90 shrink-0 z-20">
        <button
          type="button"
          onClick={() => (contracts.length > 0 || !isViewer) && setMobileSheet('contracts')}
          className="flex items-center gap-1.5 min-w-0 flex-1 text-left py-1 pr-1"
        >
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              contract.status === 'stamped' ? 'bg-emerald-500' : 'bg-amber-500'
            }`}
          />
          <span className="font-semibold text-xs text-slate-900 truncate">{contract.title}</span>
          {(contracts.length > 0 || !isViewer) && <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />}
        </button>

        <div className="flex items-center gap-1.5 shrink-0">
          {/* 页码速跳入口 */}
          <button
            type="button"
            onClick={() => setMobileSheet('pages')}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 active:bg-slate-200 text-slate-700 text-[11px] font-mono font-medium"
            title="快速切换页码"
          >
            <Layers className="w-3 h-3 text-slate-500" />
            <span>
              {currentPage}/{totalPages}
            </span>
          </button>

          {/* 缩放速调按钮 */}
          <div ref={mobileZoomRef} className="relative">
            <button
              type="button"
              onClick={() => setMobileZoomOpen(o => !o)}
              className="px-2 py-1 rounded-lg border border-slate-200 bg-white text-[11px] font-mono text-slate-600 active:bg-slate-50"
            >
              {Math.round(zoom * 100)}%
            </button>
            {mobileZoomOpen && (
              <div className="animate-modal absolute right-0 mt-1.5 flex items-center gap-1 p-1.5 rounded-xl bg-white border border-slate-200 shadow-xl z-40">
                <button
                  type="button"
                  onClick={() => setZoom(z => Math.max(0.45, +(z - 0.1).toFixed(2)))}
                  className="p-2 rounded-lg bg-slate-50 active:bg-slate-200 text-slate-700"
                  aria-label="缩小"
                >
                  <ZoomOut className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    handleFitWidth();
                    setMobileZoomOpen(false);
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-blue-50 text-blue-700 text-xs font-medium whitespace-nowrap"
                >
                  适合屏宽
                </button>
                <button
                  type="button"
                  onClick={() => setZoom(z => Math.min(1.4, +(z + 0.1).toFixed(2)))}
                  className="p-2 rounded-lg bg-slate-50 active:bg-slate-200 text-slate-700"
                  aria-label="放大"
                >
                  <ZoomIn className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>

          {stampedFile && (
            <button
              type="button"
              onClick={() => triggerDownload(stampedFile.download_url, stampedFile.original_filename)}
              aria-label="下载已签发 PDF"
              title="下载已签发 PDF"
              className="p-1.5 rounded-lg bg-emerald-600 text-white active:bg-emerald-700 shadow-sm"
            >
              <Download className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* 桌面端单行精简工作栏（原样保留） */}
      <div className="hidden lg:flex bg-white border-b border-slate-200/90 px-4 py-2 items-center justify-between gap-2 shrink-0 z-20">
        <div className="flex items-center gap-2 min-w-0">
          <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[11px] font-medium font-mono shrink-0">
            {totalPages} 页
          </span>

          {/* 合同快捷切换下拉 */}
          <div ref={contractMenuRef} className="relative min-w-0">
            <button
              type="button"
              onClick={() => (contracts.length > 0 || !isViewer) && setContractMenuOpen(o => !o)}
              className="flex items-center gap-1.5 px-2 py-1 -mx-1 rounded-lg hover:bg-slate-100/80 transition max-w-[380px] text-left"
              title="切换待盖章合同或上传新合同"
            >
              <span className="font-semibold text-sm text-slate-900 truncate">{contract.title}</span>
              <span className="hidden xl:inline text-xs font-mono text-slate-400 shrink-0">
                {contract.contract_no}
              </span>
              {(contracts.length > 0 || !isViewer) && (
                <ChevronDown
                  className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform ${
                    contractMenuOpen ? 'rotate-180 text-blue-600' : ''
                  }`}
                />
              )}
            </button>

            {contractMenuOpen && (contracts.length > 0 || !isViewer) && (
              <div className="animate-modal absolute left-0 mt-1.5 w-96 max-h-80 overflow-y-auto thin-scrollbar rounded-xl bg-white border border-slate-200 shadow-xl shadow-slate-900/10 p-1.5 z-40">
                <div className="px-2.5 py-1.5 flex items-center justify-between text-[11px] text-slate-400 font-medium">
                  <span>待盖章合同（共 {contracts.length} 份）</span>
                  <div className="flex items-center gap-2.5">
                    {!isViewer && (
                      <button
                        type="button"
                        onClick={() => {
                          setContractMenuOpen(false);
                          openUploadDialog(null);
                        }}
                        className="inline-flex items-center gap-0.5 text-blue-600 font-semibold hover:underline"
                      >
                        <Plus className="w-3 h-3" />
                        上传新合同
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setContractMenuOpen(false);
                        onGoContracts();
                      }}
                      className="text-slate-500 hover:text-blue-600 hover:underline"
                    >
                      全部台账
                    </button>
                  </div>
                </div>
                {contracts.length === 0 ? (
                  <div className="px-2.5 py-4 text-center text-xs text-slate-400">暂无其他待盖章合同</div>
                ) : (
                  <div className="space-y-0.5 mt-0.5">
                    {contracts.map(c => {
                      const active = c.id === contract.id;
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => {
                            setContractMenuOpen(false);
                            if (!active) onSelectContract(c.id);
                          }}
                          className={`w-full text-left px-2.5 py-2 rounded-lg text-xs flex items-center justify-between gap-2 transition ${
                            active ? 'bg-blue-50 text-blue-800' : 'hover:bg-slate-50 text-slate-700'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className={`truncate ${active ? 'font-semibold' : 'font-medium'}`}>{c.title}</div>
                            <div className="text-[11px] text-slate-400 font-mono mt-0.5">{c.contract_no}</div>
                          </div>
                          <span className="px-1.5 py-0.5 rounded-full text-[10px] font-medium whitespace-nowrap shrink-0 bg-amber-50 text-amber-700">
                            待盖章
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          <span
            className={`px-2 py-0.5 rounded-full text-[11px] font-medium whitespace-nowrap shrink-0 ${
              contract.status === 'stamped'
                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/80'
                : 'bg-amber-50 text-amber-700 border border-amber-200/80'
            }`}
          >
            {contract.status === 'stamped' ? '已签发' : '待盖章'}
          </span>
        </div>

        {/* 右侧工具操作组 */}
        <div className="flex items-center gap-2">
          {stampedFile && (
            <button
              type="button"
              onClick={() => triggerDownload(stampedFile.download_url, stampedFile.original_filename)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium shadow-sm transition"
            >
              <Download className="w-3.5 h-3.5" />
              下载已签发 PDF
            </button>
          )}
          <button
            type="button"
            disabled={locating || !primarySeal}
            onClick={handleAutoLocate}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-50 text-blue-700 border border-blue-200/90 hover:bg-blue-100/80 text-xs font-medium transition disabled:opacity-50"
          >
            {locating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
            智能预放正章
          </button>

          {/* 缩放控制组 */}
          <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white text-xs overflow-hidden">
            <button
              type="button"
              onClick={() => setZoom(z => Math.max(0.6, +(z - 0.1).toFixed(2)))}
              title="缩小"
              className="px-2 py-1.5 text-slate-600 hover:bg-slate-100 transition"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="px-1.5 font-mono text-[11px] min-w-[42px] text-center text-slate-700 select-none">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom(z => Math.min(1.4, +(z + 0.1).toFixed(2)))}
              title="放大"
              className="px-2 py-1.5 text-slate-600 hover:bg-slate-100 transition"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleFitWidth}
              title="自适应画布宽度"
              className="px-2 py-1.5 border-l border-slate-200 text-slate-500 hover:text-blue-600 hover:bg-slate-50 transition"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            disabled={stamps.length === 0}
            onClick={() => setShowClearConfirm(true)}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-600 hover:text-red-600 hover:border-red-200 hover:bg-red-50/50 transition disabled:opacity-40 disabled:cursor-not-allowed"
          >
            清空落章
          </button>
        </div>
      </div>

      {/* 主工作区：桌面三栏锁定 / 手机全屏画布 + 吸底专属操作栏 */}
      <div className="flex-1 min-h-0 flex flex-col lg:grid lg:grid-cols-[152px_1fr_336px]">
        {/* 左栏：桌面端真实页面缩略图导航 */}
        <aside className="hidden lg:flex flex-col bg-slate-100/80 border-r border-slate-200/90 p-3 gap-2.5 overflow-y-auto thin-scrollbar min-h-0">
          <div className="text-[11px] font-medium text-slate-500 flex items-center justify-between px-0.5">
            <span>页面缩略图</span>
            <span className="font-mono text-slate-400">
              {currentPage}/{totalPages}
            </span>
          </div>
          {Array.from({ length: totalPages }, (_, i) => i + 1).map(p => {
            const cnt = stamps.filter(s => s.page === p).length;
            const active = currentPage === p;
            const hasSeamOnPage = seamEffective && !(seam.skip_first_page && p === 1);
            return (
              <button key={p} type="button" onClick={() => scrollToPage(p)} className="text-left group focus:outline-none">
                <div
                  className={`relative rounded-lg border-2 bg-white aspect-[210/297] p-1 overflow-hidden transition-all ${
                    active
                      ? 'border-blue-600 shadow-md shadow-blue-600/10 ring-2 ring-blue-500/15'
                      : 'border-slate-200/90 group-hover:border-slate-400'
                  }`}
                >
                  <PdfThumbnail pdfDoc={pdfDoc} pageNumber={p} />

                  {cnt > 0 && (
                    <span className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded bg-red-600/95 text-white text-[10px] font-mono shadow-sm leading-none">
                      正章×{cnt}
                    </span>
                  )}

                  {hasSeamOnPage && (
                    <div
                      className={`absolute ${seam.side === 'right' ? 'right-0' : 'left-0'} w-1.5 h-6 bg-red-600/85 rounded-sm`}
                      style={{ top: `${seam.y_ratio * 100}%`, transform: 'translateY(-50%)' }}
                    />
                  )}
                </div>
                <div
                  className={`mt-1 px-0.5 text-[11px] flex items-center justify-between ${
                    active ? 'text-blue-700 font-semibold' : 'text-slate-500'
                  }`}
                >
                  <span>第 {p} 页</span>
                  {hasSeamOnPage && <span className="text-[10px] text-red-500">骑缝</span>}
                </div>
              </button>
            );
          })}
        </aside>

        {/* 中栏：PDF.js 真实渲染画布（含不挤占高度的悬浮提示条） */}
        <div className="relative flex-1 min-h-0 flex flex-col bg-slate-200/65 overflow-hidden">
          {locateHint && (
            <div className="absolute top-2.5 inset-x-3 z-10 flex justify-center pointer-events-none animate-toast">
              <div
                title={locateHint}
                className="pointer-events-auto max-w-full sm:max-w-xl flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/95 backdrop-blur border border-blue-200 shadow-lg shadow-slate-900/10 text-[11px] sm:text-xs text-slate-700"
              >
                <Sparkles className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                <span className="min-w-0 truncate">{locateHint}</span>
                <button
                  type="button"
                  onClick={() => setLocateHint('')}
                  aria-label="关闭提示"
                  className="p-0.5 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100 shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          <div
            ref={canvasScrollRef}
            className={`flex-1 overflow-auto thin-scrollbar px-3 sm:px-8 pb-8 sm:pb-10 flex flex-col items-center gap-5 sm:gap-7 ${
              locateHint ? 'pt-12 sm:pt-14' : 'pt-4 sm:pt-6'
            }`}
          >
            {loadingPdf && (
              <div className="py-20 text-slate-600 text-xs flex flex-col items-center gap-2.5">
                <RefreshCw className="w-5 h-5 animate-spin text-blue-600" />
                <span>正在加载高清定版合同...</span>
              </div>
            )}
            {pdfError && (
              <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs">{pdfError}</div>
            )}
            {pdfDoc &&
              Array.from({ length: pdfDoc.numPages }, (_, i) => i + 1).map(pageNum => (
                <PdfPageCanvas
                  key={pageNum}
                  pdfDoc={pdfDoc}
                  pageNumber={pageNum}
                  totalPages={pdfDoc.numPages}
                  zoom={zoom}
                  stamps={stamps.filter(s => s.page === pageNum)}
                  seals={seals}
                  selectedStampId={selectedId}
                  seam={seam}
                  onSelectStamp={(id, p) => {
                    setSelectedId(id);
                    setCurrentPage(p);
                  }}
                  onMoveStamp={(id, cx, cy) =>
                    setStamps(prev => prev.map(s => (s.localId === id ? { ...s, cx_ratio: cx, cy_ratio: cy } : s)))
                  }
                  onUpdateAngle={(id, angleDeg) =>
                    setStamps(prev => prev.map(s => (s.localId === id ? { ...s, angle_deg: angleDeg } : s)))
                  }
                  onDeleteStamp={id => {
                    setStamps(prev => prev.filter(s => s.localId !== id));
                    if (selectedId === id) setSelectedId(null);
                  }}
                  onDropSeal={(sealId, p, cx, cy) => addStampAt(sealId, p, cx, cy)}
                  onPageWidthReady={handlePageWidthReady}
                />
              ))}
          </div>
        </div>

        {/* 右栏：桌面端完整侧边配置栏 + 吸底主签发按钮 */}
        <aside className="hidden lg:flex bg-white border-l border-slate-200/90 flex-col min-h-0">
          <div className="flex-1 overflow-y-auto thin-scrollbar p-4 space-y-4">
            {/* 1. 选择印章 */}
            <section>
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-xs font-semibold text-slate-800">
                  选择印章
                  <span className="ml-1.5 font-normal text-slate-400">点击盖至第 {currentPage} 页或拖拽落章</span>
                </h3>
                <button
                  type="button"
                  onClick={onGoSeals}
                  className="text-[11px] font-medium text-blue-600 hover:underline shrink-0"
                >
                  印章管理
                </button>
              </div>
              {activeSeals.length === 0 ? (
                <div className="text-xs text-slate-500 p-3 rounded-xl bg-amber-50/70 border border-amber-200/80 leading-relaxed">
                  {isViewer
                    ? '您当前角色为「只读审计员」，仅可预览合同，无盖章操作权限。'
                    : hasEnabledEnterpriseSeals
                      ? '您当前尚未获得任何公章的使用授权，请联系企业管理员或印章管理员为您开通授权。'
                      : '暂无可用印章，请先前往电子章库新增或启用印章。'}
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  {activeSeals.map(seal => (
                    <button
                      key={seal.id}
                      type="button"
                      draggable
                      onDragStart={e => {
                        e.dataTransfer.setData(SEAL_DRAG_MIME, seal.id);
                        e.dataTransfer.effectAllowed = 'copy';
                      }}
                      onClick={() => addStamp(seal.id)}
                      className="group p-2.5 rounded-xl border border-slate-200/90 bg-slate-50/70 hover:border-blue-400 hover:bg-blue-50/40 active:scale-[0.98] transition-all flex flex-col items-center gap-1 cursor-grab active:cursor-grabbing"
                      title={`点击盖到第 ${currentPage} 页，或直接拖到左侧合同任意位置`}
                    >
                      <div className="w-12 h-12 flex items-center justify-center p-1">
                        <img
                          src={api.sealImageUrl(seal.id, true)}
                          alt={seal.name}
                          draggable={false}
                          className="max-w-full max-h-full object-contain group-hover:scale-105 transition-transform"
                        />
                      </div>
                      <div className="text-xs font-medium text-slate-800 truncate w-full text-center">{seal.name}</div>
                      <div className="text-[10px] text-slate-400 font-mono">
                        {seal.width_mm}×{seal.height_mm}mm
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </section>

            {/* 2. 已落正章与位置微调 */}
            <section className="p-3 rounded-xl border border-slate-200/90 bg-slate-50/70 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-800">正章位置与角度微调</span>
                <span className="text-[11px] text-slate-400 font-mono">{stamps.length} 枚</span>
              </div>

              {stamps.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {stamps.map((st, idx) => {
                    const seal = seals.find(s => s.id === st.seal_id);
                    const active = st.localId === selectedId;
                    return (
                      <button
                        key={st.localId}
                        type="button"
                        onClick={() => {
                          setSelectedId(st.localId);
                          scrollToPage(st.page);
                        }}
                        className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] transition ${
                          active
                            ? 'bg-blue-600 text-white border-blue-600 font-medium shadow-sm'
                            : 'bg-white text-slate-600 border-slate-200 hover:border-blue-300'
                        }`}
                      >
                        <span className="font-mono">P{st.page}</span>
                        <span className="max-w-[96px] truncate">{seal?.name || `印章${idx + 1}`}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {selectedStamp && selectedSeal ? (
                <div className="space-y-2.5 pt-2 border-t border-slate-200/80">
                  <div className="grid grid-cols-2 gap-2 text-[11px]">
                    <div className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200/80">
                      <div className="text-slate-400">国标尺寸</div>
                      <div className="font-mono font-medium text-slate-800 mt-0.5">
                        {selectedSeal.width_mm} × {selectedSeal.height_mm} mm
                      </div>
                    </div>
                    <div className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200/80">
                      <div className="text-slate-400">纸面中心坐标</div>
                      <div className="font-mono font-medium text-slate-800 mt-0.5">
                        {(selectedStamp.cx_ratio * pageWidthMm).toFixed(0)},{' '}
                        {(selectedStamp.cy_ratio * pageHeightMm).toFixed(0)} mm
                      </div>
                    </div>
                  </div>

                  <div>
                    <div className="flex justify-between mb-1 text-[11px]">
                      <span className="text-slate-500">盖章旋转角度</span>
                      <span className="font-mono font-medium text-slate-800">{selectedStamp.angle_deg}°</span>
                    </div>
                    <input
                      type="range"
                      min={-45}
                      max={45}
                      value={selectedStamp.angle_deg}
                      onChange={e => {
                        const val = Number(e.target.value);
                        setStamps(prev =>
                          prev.map(s => (s.localId === selectedStamp.localId ? { ...s, angle_deg: val } : s))
                        );
                      }}
                      className="w-full accent-blue-600 cursor-pointer"
                    />
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        const jitter = (Math.random() > 0.5 ? 1 : -1) * (Math.floor(Math.random() * 11) + 4);
                        setStamps(prev =>
                          prev.map(s => (s.localId === selectedStamp.localId ? { ...s, angle_deg: jitter } : s))
                        );
                      }}
                      className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 rounded-lg border border-slate-200 bg-white hover:border-blue-400 hover:text-blue-700 font-medium text-slate-700 transition"
                    >
                      <Dices className="w-3.5 h-3.5" />
                      随机微偏
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setStamps(prev =>
                          prev.map(s => (s.localId === selectedStamp.localId ? { ...s, angle_deg: 0 } : s))
                        )
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:border-blue-400 text-slate-600 hover:text-blue-700 transition"
                      title="角度归正为 0°"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      0°
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setStamps(prev => prev.filter(s => s.localId !== selectedStamp.localId));
                        setSelectedId(null);
                      }}
                      className="p-1.5 rounded-lg border border-red-200 text-red-600 bg-white hover:bg-red-50 transition"
                      title="删除选中印章"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="text-[11px] text-slate-400">提示：可用键盘方向键微调位置，按 Shift 加速，Del 移除</div>
                </div>
              ) : (
                <div className="text-[11px] text-slate-500 leading-relaxed">
                  点击画布上已放置的印章即可选中微调，或点击顶部「智能预放正章」。
                </div>
              )}
            </section>

            {renderSeamSection()}
            {renderOutputModeSection()}
          </div>

          {/* 桌面吸底主签发栏 */}
          <div className="shrink-0 p-3.5 border-t border-slate-200 bg-white/95 backdrop-blur space-y-2.5 shadow-[0_-6px_16px_-10px_rgba(15,23,42,0.12)]">
            <div className="flex items-center justify-between text-[11px] text-slate-500">
              <span>
                正章 <strong className="font-mono text-slate-800">{stamps.length}</strong> 枚 · 骑缝{' '}
                <strong className={seamEffective ? 'text-emerald-700' : 'text-slate-500'}>
                  {seamEffective ? `${activeSeamPagesCount}页` : '未启用'}
                </strong>
              </span>
              <span className="text-slate-400">
                {outputMode === 'flattened_image' ? '防篡改合成' : '保留文字层'}
              </span>
            </div>
            <button
              type="button"
              onClick={handleSubmitSign}
              disabled={signing || isViewer || activeSeals.length === 0}
              className="w-full py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white font-semibold text-sm flex items-center justify-center gap-2 shadow-sm shadow-blue-600/20 transition disabled:opacity-50"
            >
              {signing ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileCheck2 className="w-4 h-4" />}
              {isViewer
                ? '只读审计员不可签发'
                : signing
                  ? '正在合成签发定版 PDF...'
                  : '确认盖章并签发定版 PDF'}
            </button>
          </div>
        </aside>

        {/* 移动端专属底部固定操作栏（常态签发 / 选中印章大热区拇指微调双模式） */}
        <div className="lg:hidden shrink-0 border-t border-slate-200 bg-white/95 backdrop-blur px-3 pt-2 pb-safe shadow-[0_-4px_16px_-8px_rgba(15,23,42,0.16)] z-20">
          {selectedStamp && selectedSeal ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 font-mono text-[11px] font-semibold shrink-0">
                    P{selectedStamp.page}
                  </span>
                  <span className="font-semibold text-slate-800 truncate">{selectedSeal.name}</span>
                  <span className="font-mono text-[11px] text-slate-400 shrink-0">{selectedStamp.angle_deg}°</span>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedId(null)}
                  className="px-3 py-1 rounded-lg bg-blue-600 text-white text-xs font-medium shrink-0 active:bg-blue-700"
                >
                  完成微调
                </button>
              </div>

              <input
                type="range"
                min={-45}
                max={45}
                value={selectedStamp.angle_deg}
                onChange={e => {
                  const val = Number(e.target.value);
                  setStamps(prev =>
                    prev.map(s => (s.localId === selectedStamp.localId ? { ...s, angle_deg: val } : s))
                  );
                }}
                aria-label="旋转角度"
                className="w-full accent-blue-600 cursor-pointer"
              />

              <div className="grid grid-cols-5 gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setStamps(prev =>
                      prev.map(s =>
                        s.localId === selectedStamp.localId ? { ...s, angle_deg: clampAngle(s.angle_deg - 5) } : s
                      )
                    )
                  }
                  className="h-9 rounded-lg border border-slate-200 bg-slate-50 active:bg-slate-200 text-slate-700 text-xs font-medium flex items-center justify-center gap-0.5"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  5°
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setStamps(prev =>
                      prev.map(s =>
                        s.localId === selectedStamp.localId ? { ...s, angle_deg: clampAngle(s.angle_deg + 5) } : s
                      )
                    )
                  }
                  className="h-9 rounded-lg border border-slate-200 bg-slate-50 active:bg-slate-200 text-slate-700 text-xs font-medium flex items-center justify-center gap-0.5"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                  5°
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const jitter = (Math.random() > 0.5 ? 1 : -1) * (Math.floor(Math.random() * 11) + 4);
                    setStamps(prev =>
                      prev.map(s => (s.localId === selectedStamp.localId ? { ...s, angle_deg: jitter } : s))
                    );
                  }}
                  className="h-9 rounded-lg border border-slate-200 bg-slate-50 active:bg-slate-200 text-slate-700 text-xs font-medium flex items-center justify-center gap-1"
                >
                  <Dices className="w-3.5 h-3.5" />
                  微偏
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setStamps(prev =>
                      prev.map(s => (s.localId === selectedStamp.localId ? { ...s, angle_deg: 0 } : s))
                    )
                  }
                  className="h-9 rounded-lg border border-slate-200 bg-slate-50 active:bg-slate-200 text-slate-700 text-xs font-medium flex items-center justify-center"
                >
                  归正
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStamps(prev => prev.filter(s => s.localId !== selectedStamp.localId));
                    setSelectedId(null);
                  }}
                  className="h-9 rounded-lg border border-red-200 bg-red-50 active:bg-red-100 text-red-600 text-xs font-medium flex items-center justify-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  删除
                </button>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setMobileSheet('seals')}
                className="flex flex-col items-center justify-center gap-0.5 min-w-[54px] py-1 px-1.5 rounded-xl text-slate-700 active:bg-slate-100"
              >
                <Stamp className="w-4 h-4 text-red-600" />
                <span className="text-[11px] font-medium leading-none">选印章</span>
              </button>

              <button
                type="button"
                disabled={locating || !primarySeal}
                onClick={handleAutoLocate}
                className="flex flex-col items-center justify-center gap-0.5 min-w-[54px] py-1 px-1.5 rounded-xl text-slate-700 active:bg-slate-100 disabled:opacity-40"
              >
                {locating ? (
                  <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
                ) : (
                  <Sparkles className="w-4 h-4 text-blue-600" />
                )}
                <span className="text-[11px] font-medium leading-none">智能预放</span>
              </button>

              <button
                type="button"
                onClick={() => setMobileSheet('settings')}
                className="relative flex flex-col items-center justify-center gap-0.5 min-w-[54px] py-1 px-1.5 rounded-xl text-slate-700 active:bg-slate-100"
              >
                <SlidersHorizontal className="w-4 h-4 text-slate-600" />
                <span className="text-[11px] font-medium leading-none">骑缝设置</span>
                {seamEffective && (
                  <span className="absolute top-1 right-2 w-1.5 h-1.5 rounded-full bg-emerald-500" />
                )}
              </button>

              <button
                type="button"
                onClick={handleSubmitSign}
                disabled={signing || isViewer || activeSeals.length === 0}
                className="flex-1 h-10 px-3 rounded-xl bg-blue-600 active:bg-blue-700 text-white font-semibold text-xs flex items-center justify-center gap-1.5 shadow-sm shadow-blue-600/25 disabled:opacity-50"
              >
                {signing ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileCheck2 className="w-4 h-4" />}
                <span className="truncate">
                  {isViewer
                    ? '只读角色不可签发'
                    : signing
                      ? '签发中...'
                      : `确认签发（${stamps.length}正章${seamEffective ? '+骑缝' : ''}）`}
                </span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* 移动端 BottomSheet 1：选择印章 */}
      <BottomSheet
        open={mobileSheet === 'seals'}
        title="选择印章落章"
        subtitle={`点击任意印章将立即盖至当前第 ${currentPage} 页`}
        headerRight={
          <button
            type="button"
            onClick={() => {
              setMobileSheet(null);
              onGoSeals();
            }}
            className="text-xs font-medium text-blue-600"
          >
            管理印章
          </button>
        }
        onClose={() => setMobileSheet(null)}
      >
        {activeSeals.length === 0 ? (
          <div className="text-xs text-slate-500 py-8 text-center px-4">
            {isViewer
              ? '您当前为只读审计员，无盖章操作权限。'
              : hasEnabledEnterpriseSeals
                ? '您尚未获得任何公章使用授权，请联系企业管理员或印章管理员授权。'
                : '暂无可用印章，请先前往电子章库新增或启用。'}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2.5">
            {activeSeals.map(seal => (
              <button
                key={seal.id}
                type="button"
                onClick={() => addStamp(seal.id, true)}
                className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 active:border-blue-500 active:bg-blue-50/60 transition flex flex-col items-center gap-1.5"
              >
                <div className="w-14 h-14 flex items-center justify-center p-1">
                  <img
                    src={api.sealImageUrl(seal.id, true)}
                    alt={seal.name}
                    className="max-w-full max-h-full object-contain"
                  />
                </div>
                <div className="text-xs font-semibold text-slate-800 truncate w-full text-center">{seal.name}</div>
                <div className="text-[11px] text-slate-400 font-mono">
                  {seal.width_mm}×{seal.height_mm}mm
                </div>
              </button>
            ))}
          </div>
        )}
      </BottomSheet>

      {/* 移动端 BottomSheet 2：骑缝章、已放正章管理与签发安全模式 */}
      <BottomSheet
        open={mobileSheet === 'settings'}
        title="骑缝章与签发设置"
        subtitle={`当前正章 ${stamps.length} 枚 · 骑缝 ${seamEffective ? `${activeSeamPagesCount} 页` : '未启用'}`}
        onClose={() => setMobileSheet(null)}
      >
        <div className="space-y-3.5">
          {stamps.length > 0 && (
            <section className="p-3 rounded-xl border border-slate-200/90 bg-slate-50/70 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-800">已放置正章（点击定位微调）</span>
                <button
                  type="button"
                  onClick={() => {
                    setMobileSheet(null);
                    setShowClearConfirm(true);
                  }}
                  className="text-[11px] text-red-600 font-medium"
                >
                  清空全部
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {stamps.map((st, idx) => {
                  const seal = seals.find(s => s.id === st.seal_id);
                  return (
                    <button
                      key={st.localId}
                      type="button"
                      onClick={() => {
                        setMobileSheet(null);
                        setSelectedId(st.localId);
                        scrollToPage(st.page);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs active:border-blue-500"
                    >
                      <span className="font-mono text-blue-600 font-semibold">P{st.page}</span>
                      <span className="max-w-[120px] truncate">{seal?.name || `印章${idx + 1}`}</span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}
          {renderSeamSection()}
          {renderOutputModeSection()}
        </div>
      </BottomSheet>

      {/* 移动端 BottomSheet 3：快速跳页 */}
      <BottomSheet
        open={mobileSheet === 'pages'}
        title="快速跳转页码"
        subtitle={`共 ${totalPages} 页，当前位于第 ${currentPage} 页`}
        onClose={() => setMobileSheet(null)}
      >
        <div className="grid grid-cols-3 gap-2">
          {Array.from({ length: totalPages }, (_, i) => i + 1).map(p => {
            const cnt = stamps.filter(s => s.page === p).length;
            const active = currentPage === p;
            const hasSeam = seamEffective && !(seam.skip_first_page && p === 1);
            return (
              <button
                key={p}
                type="button"
                onClick={() => {
                  setMobileSheet(null);
                  scrollToPage(p);
                }}
                className={`p-3 rounded-xl border text-left transition flex flex-col gap-1 ${
                  active
                    ? 'border-blue-500 bg-blue-50 text-blue-800 font-semibold'
                    : 'border-slate-200 bg-white text-slate-700 active:bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between text-xs">
                  <span>第 {p} 页</span>
                  {hasSeam && <span className="w-1.5 h-1.5 rounded-full bg-red-500" />}
                </div>
                <div className="text-[11px] font-normal text-slate-400">
                  {cnt > 0 ? <span className="text-red-600 font-medium">正章 ×{cnt}</span> : hasSeam ? '含骑缝' : '无落章'}
                </div>
              </button>
            );
          })}
        </div>
      </BottomSheet>

      {/* 移动端 BottomSheet 4：切换待盖章合同 */}
      <BottomSheet
        open={mobileSheet === 'contracts'}
        title={`待盖章合同（${contracts.length}）`}
        headerRight={
          <button
            type="button"
            onClick={() => {
              setMobileSheet(null);
              onGoContracts();
            }}
            className="text-xs font-medium text-blue-600"
          >
            前往台账
          </button>
        }
        onClose={() => setMobileSheet(null)}
      >
        <div className="space-y-2">
          {!isViewer && (
            <button
              type="button"
              onClick={() => {
                setMobileSheet(null);
                openUploadDialog(null);
              }}
              className="w-full py-2.5 px-3 rounded-xl bg-blue-50 border border-blue-200/80 text-blue-700 text-xs font-semibold flex items-center justify-center gap-1.5 active:bg-blue-100"
            >
              <FileUp className="w-3.5 h-3.5" />
              上传新合同
            </button>
          )}
          {contracts.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-400">暂无其他待盖章合同</div>
          ) : (
            <div className="space-y-1.5">
              {contracts.map(c => {
                const active = c.id === contract.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setMobileSheet(null);
                      if (!active) onSelectContract(c.id);
                    }}
                    className={`w-full text-left px-3 py-2.5 rounded-xl border text-xs flex items-center justify-between gap-2 transition ${
                      active
                        ? 'bg-blue-50/80 border-blue-300 text-blue-900'
                        : 'bg-white border-slate-200/80 text-slate-700 active:bg-slate-50'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className={`truncate ${active ? 'font-semibold' : 'font-medium'}`}>{c.title}</div>
                      <div className="text-[11px] text-slate-400 font-mono mt-0.5">{c.contract_no}</div>
                    </div>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-medium whitespace-nowrap shrink-0 bg-amber-50 text-amber-700">
                      待盖章
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </BottomSheet>

      {/* 清空落章确认弹窗 */}
      <ConfirmDialog
        open={showClearConfirm}
        title="清空全部正章？"
        description={`将移除当前合同画布上已放置的 ${stamps.length} 枚正章（不影响骑缝章配置及已签发历史文件）。`}
        confirmLabel="确认清空"
        danger
        onConfirm={() => {
          setStamps([]);
          setSelectedId(null);
          setShowClearConfirm(false);
          showToast('已清空当前画布落章', 'info');
        }}
        onCancel={() => setShowClearConfirm(false)}
      />

      {/* 骑缝拼合检验弹窗 */}
      <ModalPortal open={showSeamModal} onClose={() => setShowSeamModal(false)}>
        <div className="animate-modal bg-white rounded-2xl max-w-lg w-full max-h-[90dvh] flex flex-col shadow-2xl border border-slate-200/90 overflow-hidden my-auto">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between shrink-0">
            <div>
              <h3 className="font-semibold text-base text-slate-900">骑缝章跨页拼合检验</h3>
              <p className="text-xs text-slate-500 mt-0.5">校验各页边缘印章切片拼接后是否严丝合缝</p>
            </div>
            <button
              type="button"
              onClick={() => setShowSeamModal(false)}
              aria-label="关闭"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-4 sm:p-5">
            {seamEffective ? (
              <div className="p-4 sm:p-5 rounded-xl bg-slate-50 border border-slate-200 flex flex-col items-center gap-3.5">
                <div className="flex bg-white p-3 sm:p-4 rounded-xl border border-slate-200 shadow-inner">
                  {Array.from({ length: Math.min(activeSeamPagesCount, 12) }, (_, idx) => {
                    const cnt = Math.min(activeSeamPagesCount, 12);
                    const full = 160;
                    const sw = full / cnt;
                    const displayPageNum = seam.skip_first_page ? idx + 2 : idx + 1;
                    return (
                      <div key={idx} className="flex flex-col items-center">
                        <span className="text-[10px] font-mono text-slate-400 mb-1">P{displayPageNum}</span>
                        <div
                          className={`relative overflow-hidden ${idx < cnt - 1 ? 'border-r border-dashed border-blue-400' : ''}`}
                          style={{ width: `${sw}px`, height: `${full}px` }}
                        >
                          <img
                            src={api.sealImageUrl(seam.seal_id, true)}
                            alt="骑缝检验"
                            style={{
                              position: 'absolute',
                              left: `${-idx * sw}px`,
                              top: 0,
                              width: `${full}px`,
                              height: `${full}px`,
                              maxWidth: 'none',
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-700 font-medium text-center">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {activeSeamPagesCount} 页边缘切片纵向对齐（Y = {Math.round(seam.y_ratio * 100)}%），拼接完整无错位
                  </span>
                </div>
              </div>
            ) : (
              <div className="text-xs text-slate-500 py-8 text-center">
                请先开启骑缝章并确保参与骑缝的页数不少于 2 页。
              </div>
            )}
          </div>
          <div className="px-5 py-3.5 bg-slate-50/70 border-t border-slate-100 flex justify-end shrink-0 pb-safe">
            <button
              type="button"
              onClick={() => setShowSeamModal(false)}
              className="px-4 py-2 sm:py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium transition"
            >
              完成检验
            </button>
          </div>
        </div>
      </ModalPortal>

      {/* 签发成功 + 直接下载真 PDF 弹窗 */}
      <ModalPortal open={Boolean(signResult)} onClose={() => handleCloseSignResult()}>
        {signResult && (
          <div className="animate-modal bg-white rounded-2xl max-w-md w-full max-h-[90dvh] flex flex-col shadow-2xl border border-slate-200/90 overflow-hidden text-xs my-auto">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2 text-emerald-700 font-semibold text-base">
                <CheckCircle2 className="w-5 h-5" />
                <span>合同盖章签发成功</span>
              </div>
              <button
                type="button"
                onClick={() => handleCloseSignResult()}
                aria-label="关闭"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                <div className="flex justify-between gap-3">
                  <span className="text-slate-500 shrink-0">成品文件</span>
                  <span className="font-medium text-slate-800 truncate">{signResult.output_file.original_filename}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">文件大小</span>
                  <span className="font-mono text-slate-800">
                    {(signResult.output_file.file_size / 1024).toFixed(1)} KB · {signResult.output_file.page_count} 页
                  </span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-slate-500 shrink-0">用印摘要</span>
                  <span className="text-slate-800 text-right">{signResult.summary}</span>
                </div>
                <div className="pt-2 border-t border-slate-200/80">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">成品 SHA-256 存证指纹</span>
                    <button
                      type="button"
                      onClick={() => copySha(signResult.output_sha256)}
                      className="inline-flex items-center gap-1 text-[11px] text-blue-600 hover:text-blue-700 font-medium"
                    >
                      {copiedSha ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      {copiedSha ? '已复制' : '复制指纹'}
                    </button>
                  </div>
                  <div className="font-mono text-[11px] break-all text-slate-700 bg-white border border-slate-200/80 rounded-lg px-2.5 py-1.5 mt-1.5">
                    {signResult.output_sha256}
                  </div>
                </div>
              </div>
            </div>

            <div className="px-5 py-3.5 bg-slate-50/70 border-t border-slate-100 flex flex-wrap justify-end gap-2 shrink-0 pb-safe">
              <button
                type="button"
                onClick={() => handleCloseSignResult('audit')}
                className="px-3 py-2 sm:py-1.5 rounded-lg border border-slate-200 bg-white font-medium text-slate-700 hover:bg-slate-50 transition"
              >
                查看审计日志
              </button>
              {contracts.some(c => c.id !== signResult.contract_id) ? (
                <button
                  type="button"
                  onClick={() => handleCloseSignResult()}
                  className="px-3 py-2 sm:py-1.5 rounded-lg border border-slate-200 bg-white font-medium text-slate-700 hover:bg-slate-50 transition"
                >
                  处理下一份
                </button>
              ) : !isViewer ? (
                <button
                  type="button"
                  onClick={() => handleCloseSignResult('upload')}
                  className="px-3 py-2 sm:py-1.5 rounded-lg border border-slate-200 bg-white font-medium text-slate-700 hover:bg-slate-50 transition"
                >
                  上传新合同
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => handleCloseSignResult()}
                  className="px-3 py-2 sm:py-1.5 rounded-lg border border-slate-200 bg-white font-medium text-slate-700 hover:bg-slate-50 transition"
                >
                  完成
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  triggerDownload(signResult.output_file.download_url, signResult.output_file.original_filename)
                }
                className="inline-flex items-center gap-1.5 px-4 py-2 sm:py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold shadow-sm transition"
              >
                <Download className="w-3.5 h-3.5" />
                下载已盖章 PDF
              </button>
            </div>
          </div>
        )}
      </ModalPortal>

      {uploadDialog}
    </div>
  );
};
