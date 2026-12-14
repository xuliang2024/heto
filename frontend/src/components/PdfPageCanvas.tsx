import React, { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { Dices, RotateCcw, RotateCw, Trash2 } from 'lucide-react';
import { api } from '../api/client';
import type { PlacedStamp, SealItem, SeamConfig } from '../types/api';

const MM_TO_PT = 72 / 25.4;
export const SEAL_DRAG_MIME = 'application/x-hetong-seal-id';

interface Props {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  totalPages: number;
  zoom: number;
  stamps: PlacedStamp[];
  seals: SealItem[];
  selectedStampId: string | null;
  seam: SeamConfig;
  onSelectStamp: (id: string | null, page: number) => void;
  onMoveStamp: (id: string, cxRatio: number, cyRatio: number) => void;
  onUpdateAngle: (id: string, angleDeg: number) => void;
  onDeleteStamp: (id: string) => void;
  onDropSeal: (sealId: string, page: number, cxRatio: number, cyRatio: number) => void;
  onPageWidthReady?: (pageWidthPt: number) => void;
}

export const PdfPageCanvas: React.FC<Props> = ({
  pdfDoc,
  pageNumber,
  totalPages,
  zoom,
  stamps,
  seals,
  selectedStampId,
  seam,
  onSelectStamp,
  onMoveStamp,
  onUpdateAngle,
  onDeleteStamp,
  onDropSeal,
  onPageWidthReady,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pageBoxRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState<{ w: number; h: number }>({
    w: Math.round(595 * zoom),
    h: Math.round(842 * zoom),
  });
  const [pagePt, setPagePt] = useState<{ w: number; h: number }>({ w: 595, h: 842 });
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [isDropTarget, setIsDropTarget] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let renderTask: { cancel: () => void; promise: Promise<void> } | null = null;

    async function render() {
      const page = await pdfDoc.getPage(pageNumber);
      if (cancelled) return;
      const baseViewport = page.getViewport({ scale: 1 });
      setPagePt({ w: baseViewport.width, h: baseViewport.height });
      if (pageNumber === 1 && onPageWidthReady) {
        onPageWidthReady(baseViewport.width);
      }

      const viewport = page.getViewport({ scale: zoom });
      setSize({ w: Math.round(viewport.width), h: Math.round(viewport.height) });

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
      try {
        await renderTask.promise;
      } catch {
        // render cancelled
      }
    }

    render();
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
  }, [pdfDoc, pageNumber, zoom, onPageWidthReady]);

  function startDrag(e: React.PointerEvent, stamp: PlacedStamp) {
    e.stopPropagation();
    onSelectStamp(stamp.localId, pageNumber);
    const box = pageBoxRef.current;
    if (!box) return;
    const rect = box.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    const origCx = stamp.cx_ratio;
    const origCy = stamp.cy_ratio;
    setDraggingId(stamp.localId);

    const handleMove = (ev: PointerEvent) => {
      const nx = Math.max(0.05, Math.min(0.95, origCx + (ev.clientX - startX) / rect.width));
      const ny = Math.max(0.04, Math.min(0.96, origCy + (ev.clientY - startY) / rect.height));
      onMoveStamp(stamp.localId, Number(nx.toFixed(4)), Number(ny.toFixed(4)));
    };
    const handleUp = () => {
      setDraggingId(null);
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
  }

  function handleDragOver(e: React.DragEvent) {
    if (!Array.from(e.dataTransfer.types).includes(SEAL_DRAG_MIME)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (!isDropTarget) setIsDropTarget(true);
  }

  function handleDragLeave(e: React.DragEvent) {
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    setIsDropTarget(false);
  }

  function handleDrop(e: React.DragEvent) {
    const sealId = e.dataTransfer.getData(SEAL_DRAG_MIME);
    setIsDropTarget(false);
    if (!sealId) return;
    e.preventDefault();
    const box = pageBoxRef.current;
    if (!box) return;
    const rect = box.getBoundingClientRect();
    const cx = Math.max(0.06, Math.min(0.94, (e.clientX - rect.left) / rect.width));
    const cy = Math.max(0.05, Math.min(0.95, (e.clientY - rect.top) / rect.height));
    onDropSeal(sealId, pageNumber, Number(cx.toFixed(4)), Number(cy.toFixed(4)));
  }

  // 计算本页骑缝章切片
  const seamSeal = seam.enabled ? seals.find(s => s.id === seam.seal_id) : undefined;
  const activeSeamPages = Array.from({ length: totalPages }, (_, i) => i + 1).filter(
    p => !(seam.skip_first_page && p === 1)
  );
  const seamIdxInAll = activeSeamPages.indexOf(pageNumber);

  let seamNode: React.ReactNode = null;
  if (seamSeal && activeSeamPages.length >= 2 && seamIdxInAll >= 0) {
    const groupSize = activeSeamPages.length <= 20 ? activeSeamPages.length : seam.group_size;
    const grpStart = Math.floor(seamIdxInAll / groupSize) * groupSize;
    const grpLen = Math.min(groupSize, activeSeamPages.length - grpStart);
    const sliceIdx = seamIdxInAll - grpStart;

    const fullW = seamSeal.width_mm * MM_TO_PT * zoom;
    const fullH = seamSeal.height_mm * MM_TO_PT * zoom;
    const sliceW = fullW / Math.max(2, grpLen);
    const topPx = Math.round(size.h * seam.y_ratio - fullH / 2);

    seamNode = (
      <div
        title={`第 ${pageNumber}/${totalPages} 页骑缝章切片`}
        className="seal-multiply pointer-events-none absolute z-10 overflow-hidden"
        style={{
          [seam.side]: 0,
          top: `${topPx}px`,
          width: `${sliceW}px`,
          height: `${fullH}px`,
        }}
      >
        <img
          src={api.sealImageUrl(seamSeal.id, true)}
          alt="骑缝章切片"
          draggable={false}
          style={{
            position: 'absolute',
            left: `${-sliceIdx * sliceW}px`,
            top: 0,
            width: `${fullW}px`,
            height: `${fullH}px`,
            maxWidth: 'none',
          }}
        />
      </div>
    );
  }

  const pageWidthMm = pagePt.w / MM_TO_PT;
  const pageHeightMm = pagePt.h / MM_TO_PT;
  const draggingStamp = draggingId ? stamps.find(s => s.localId === draggingId) || null : null;

  return (
    <div
      id={`pdf-page-wrap-${pageNumber}`}
      data-page-number={pageNumber}
      className="flex flex-col items-center gap-1.5 scroll-mt-6"
    >
      <div className="w-full flex items-center justify-between text-[11px] text-slate-500 px-1">
        <span className="font-medium text-slate-600">
          第 {pageNumber} / {totalPages} 页
        </span>
        <span className="font-mono text-slate-400">
          {Math.round(pageWidthMm)} × {Math.round(pageHeightMm)} mm
        </span>
      </div>

      {/* 外层容器不裁剪，确保印章靠边时选中操作条与坐标不被裁断 */}
      <div
        ref={pageBoxRef}
        onClick={() => onSelectStamp(null, pageNumber)}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`relative bg-white shadow-md shadow-slate-900/10 rounded-[3px] transition-shadow ${
          isDropTarget
            ? 'ring-2 ring-blue-500 ring-offset-2 ring-offset-slate-200/70'
            : 'ring-1 ring-slate-300/80'
        }`}
        style={{ width: `${size.w}px`, height: `${size.h}px` }}
      >
        {/* 内层裁剪：PDF 画布、骑缝切片与拖拽十字准星 */}
        <div className="relative w-full h-full overflow-hidden rounded-[3px]">
          <canvas ref={canvasRef} className="block" />
          {seamNode}

          {/* 拖拽对齐参考线 */}
          {draggingStamp && (
            <>
              <div
                className="pointer-events-none absolute top-0 bottom-0 border-l border-dashed border-blue-400/70 z-10"
                style={{ left: `${draggingStamp.cx_ratio * 100}%` }}
              />
              <div
                className="pointer-events-none absolute left-0 right-0 border-t border-dashed border-blue-400/70 z-10"
                style={{ top: `${draggingStamp.cy_ratio * 100}%` }}
              />
            </>
          )}

          {/* 拖放落章视觉提示层 */}
          {isDropTarget && (
            <div className="pointer-events-none absolute inset-0 z-20 bg-blue-500/5 border-2 border-dashed border-blue-500 flex items-center justify-center">
              <span className="px-3 py-1.5 rounded-full bg-blue-600 text-white text-xs font-medium shadow-md">
                松开鼠标即可盖章到此位置
              </span>
            </div>
          )}
        </div>

        {/* 正章交互层（置于外层，防止悬浮操作条贴边裁剪） */}
        {stamps.map(st => {
          const seal = seals.find(s => s.id === st.seal_id);
          if (!seal) return null;
          const sw = seal.width_mm * MM_TO_PT * zoom;
          const sh = seal.height_mm * MM_TO_PT * zoom;
          const left = st.cx_ratio * size.w - sw / 2;
          const top = st.cy_ratio * size.h - sh / 2;
          const selected = selectedStampId === st.localId;
          const nearTop = st.cy_ratio < 0.16;

          const clampAngle = (a: number) => Math.max(-45, Math.min(45, a));

          return (
            <div
              key={st.localId}
              onPointerDown={e => startDrag(e, st)}
              onClick={e => e.stopPropagation()}
              className={`seal-draggable absolute ${selected ? 'z-30' : 'z-20'}`}
              style={{ left: `${left}px`, top: `${top}px`, width: `${sw}px`, height: `${sh}px` }}
            >
              <img
                src={api.sealImageUrl(seal.id, true)}
                alt={seal.name}
                draggable={false}
                className="seal-multiply w-full h-full object-contain pointer-events-none"
                style={{ transform: `rotate(${st.angle_deg}deg)` }}
              />

              {/* 未选中时的轻微悬停反馈 */}
              {!selected && (
                <div className="absolute -inset-1 rounded-lg border border-transparent hover:border-blue-400/70 hover:bg-blue-500/[0.03] transition pointer-events-none" />
              )}

              {selected && (
                <>
                  {/* 选中框与四角标记 */}
                  <div className="absolute -inset-1.5 border-[1.5px] border-dashed border-blue-500 rounded-lg pointer-events-none bg-blue-500/[0.03]">
                    <span className="absolute -top-1 -left-1 w-2 h-2 rounded-full bg-white border-[1.5px] border-blue-500" />
                    <span className="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-white border-[1.5px] border-blue-500" />
                    <span className="absolute -bottom-1 -left-1 w-2 h-2 rounded-full bg-white border-[1.5px] border-blue-500" />
                    <span className="absolute -bottom-1 -right-1 w-2 h-2 rounded-full bg-white border-[1.5px] border-blue-500" />
                  </div>

                  {/* 桌面端悬浮微操作条（手机端交由底部大热区微调栏操控，避免小按钮误触） */}
                  <div
                    onPointerDown={e => e.stopPropagation()}
                    onClick={e => e.stopPropagation()}
                    className={`hidden lg:flex absolute left-1/2 -translate-x-1/2 items-center gap-0.5 px-1.5 py-1 rounded-lg bg-slate-900/95 text-white shadow-lg shadow-slate-900/25 border border-white/10 whitespace-nowrap ${
                      nearTop ? '-bottom-10' : '-top-10'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onUpdateAngle(st.localId, clampAngle(st.angle_deg - 5))}
                      title="逆时针旋转 5°"
                      className="p-1 rounded hover:bg-white/15 transition"
                    >
                      <RotateCcw className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onUpdateAngle(st.localId, clampAngle(st.angle_deg + 5))}
                      title="顺时针旋转 5°"
                      className="p-1 rounded hover:bg-white/15 transition"
                    >
                      <RotateCw className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const jitter = (Math.random() > 0.5 ? 1 : -1) * (Math.floor(Math.random() * 11) + 4);
                        onUpdateAngle(st.localId, jitter);
                      }}
                      title="模拟人工随机微偏"
                      className="p-1 rounded hover:bg-white/15 transition"
                    >
                      <Dices className="w-3 h-3" />
                    </button>
                    <div className="w-px h-3 bg-white/20 mx-0.5" />
                    <button
                      type="button"
                      onClick={() => onDeleteStamp(st.localId)}
                      title="移除此印章 (Delete)"
                      className="p-1 rounded text-red-300 hover:text-white hover:bg-red-600 transition"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>

                  {/* 真实物理坐标浮标 */}
                  <div
                    className={`absolute left-1/2 -translate-x-1/2 px-2 py-0.5 rounded-md bg-slate-900/85 text-white text-[10px] font-mono whitespace-nowrap pointer-events-none shadow ${
                      nearTop ? '-bottom-7 lg:-top-7 lg:bottom-auto' : '-top-7 lg:-bottom-7 lg:top-auto'
                    }`}
                  >
                    {(st.cx_ratio * pageWidthMm).toFixed(1)}, {(st.cy_ratio * pageHeightMm).toFixed(1)} mm · {st.angle_deg}°
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
