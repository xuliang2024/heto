import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, FileText, FileUp, Loader2, UploadCloud, X } from 'lucide-react';
import { api } from '../../api/client';
import type { ContractItem } from '../../types/api';
import { ModalPortal, useToast } from '../ui/Feedback';
import {
  CONTRACT_ACCEPT,
  CONTRACT_FILE_RE,
  CONTRACT_MAX_BYTES,
  extractDroppedFile,
  formatFileSize,
  getContractFileBadge,
  isFileDragEvent,
  setSafeCopyDropEffect,
} from './contractData';

function validateContractFile(f: File): string | null {
  if (!CONTRACT_FILE_RE.test(f.name)) {
    return '仅支持上传 .doc、.docx 或 .pdf 格式的合同文件';
  }
  if (f.size === 0) {
    return '文件内容为空，请重新选择有效的合同文件';
  }
  if (f.size > CONTRACT_MAX_BYTES) {
    return `文件大小为 ${formatFileSize(f.size)}，超出 30MB 上限`;
  }
  return null;
}

interface Props {
  initialFile?: File | null;
  onClose: () => void;
  onRefresh: () => Promise<void>;
  onOpenStudio: (contract: ContractItem) => void;
}

export function UploadContractDialog({ initialFile, onClose, onRefresh, onOpenStudio }: Props) {
  const { showToast } = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [title, setTitle] = useState('');
  const [contractNo, setContractNo] = useState('');
  const [partyA, setPartyA] = useState('');
  const [partyB, setPartyB] = useState('');
  const [amount, setAmount] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef(0);
  const autoTitleRef = useRef('');

  useEffect(() => {
    if (initialFile) {
      applySelectedFile(initialFile);
    }
    // 仅在弹窗打开传入初始文件时同步一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialFile]);

  function applySelectedFile(selected: File | null) {
    if (!selected) return;
    const err = validateContractFile(selected);
    if (err) {
      setUploadError(err);
      return;
    }
    setUploadError('');
    setFile(selected);
    const derivedTitle = selected.name.replace(CONTRACT_FILE_RE, '').trim();
    if (!title.trim() || title === autoTitleRef.current) {
      setTitle(derivedTitle);
      autoTitleRef.current = derivedTitle;
    }
  }

  function handleClearFile() {
    if (uploading) return;
    setFile(null);
    setUploadError('');
    if (title === autoTitleRef.current) {
      setTitle('');
      autoTitleRef.current = '';
    }
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  function hasDraggedFiles(e: React.DragEvent): boolean {
    return isFileDragEvent(e.dataTransfer);
  }

  function handleDragEnter(e: React.DragEvent) {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    if (uploading) return;
    dragDepthRef.current += 1;
    setIsDragging(true);
  }

  function handleDragOver(e: React.DragEvent) {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    if (uploading) return;
    setSafeCopyDropEffect(e.dataTransfer);
  }

  function handleDragLeave(e: React.DragEvent) {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragging(false);
    }
  }

  function handleDrop(e: React.DragEvent) {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setIsDragging(false);
    if (uploading) return;
    const dropped = extractDroppedFile(e.dataTransfer);
    if (!dropped) {
      setUploadError('未能读取拖入的文件，请先保存到本地或点击选择文件');
      return;
    }
    applySelectedFile(dropped);
  }

  async function handleUpload(e: React.FormEvent) {
    e.preventDefault();
    if (!file) {
      setUploadError('请先选择或拖入 .doc / .docx / .pdf 合同文件');
      return;
    }
    setUploadError('');
    setUploading(true);
    try {
      const created = await api.uploadContract({
        file,
        title: title.trim() || undefined,
        contract_no: contractNo.trim() || undefined,
        party_a: partyA.trim(),
        party_b: partyB.trim(),
        amount: amount.trim(),
      });
      await onRefresh();
      if (created.status === 'failed') {
        setUploadError(created.error_message || '文档转档失败，请确认文件未损坏或未加密');
        return;
      }
      onClose();
      showToast(`已上传并定版「${created.title}」，已载入盖章工作台`, 'success');
      onOpenStudio(created);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : '上传转档失败');
    } finally {
      setUploading(false);
    }
  }

  const inputClass =
    'w-full px-3 py-2 rounded-lg border border-slate-200 bg-white text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 transition disabled:bg-slate-50 disabled:text-slate-500';

  return (
    <ModalPortal
      open
      role="dialog"
      aria-modal="true"
      aria-label="上传合同"
      onClose={onClose}
      closeDisabled={uploading}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <div className="animate-modal bg-white rounded-2xl max-w-lg w-full max-h-[90dvh] flex flex-col shadow-2xl border border-slate-200/90 overflow-hidden my-auto">
        {/* 固定头部 */}
        <div className="px-5 sm:px-6 py-4 border-b border-slate-100 flex items-start justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
              <FileUp className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="font-semibold text-base text-slate-900 leading-tight">上传合同</h3>
              <p className="text-xs text-slate-500 mt-0.5">保留原件，自动生成定版 PDF 并识别盖章位置</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={uploading}
            aria-label="关闭弹窗"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 独立滚动表单区 */}
        <form id="upload-contract-form" onSubmit={handleUpload} className="flex-1 overflow-y-auto thin-scrollbar p-5 sm:p-6 space-y-4">
          {/* 文件拖拽上传区 */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-medium text-slate-700">
                合同文件 <span className="text-red-500">*</span>
              </label>
              <span className="text-[11px] text-slate-400">支持 .doc / .docx / .pdf · 上限 30MB</span>
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept={CONTRACT_ACCEPT}
              disabled={uploading}
              onChange={e => {
                const f = e.target.files?.[0] || null;
                applySelectedFile(f);
                e.target.value = '';
              }}
              className="hidden"
            />

            {!file ? (
              <div
                role="button"
                tabIndex={uploading ? -1 : 0}
                onClick={() => !uploading && fileInputRef.current?.click()}
                onKeyDown={e => {
                  if (!uploading && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                className={`group rounded-xl border-2 border-dashed px-4 py-6 sm:py-7 flex flex-col items-center justify-center text-center transition-all select-none ${
                  uploading
                    ? 'opacity-60 cursor-not-allowed border-slate-200 bg-slate-50'
                    : isDragging
                      ? 'cursor-copy border-blue-500 bg-blue-50/80 ring-4 ring-blue-500/10'
                      : 'cursor-pointer border-slate-200 bg-slate-50/70 hover:border-blue-400 hover:bg-blue-50/40'
                }`}
              >
                <div
                  className={`w-10 h-10 sm:w-11 sm:h-11 rounded-full flex items-center justify-center mb-2 transition-colors ${
                    isDragging
                      ? 'bg-blue-100 text-blue-600'
                      : 'bg-white text-slate-400 border border-slate-200/80 shadow-sm group-hover:text-blue-600 group-hover:border-blue-200'
                  }`}
                >
                  <UploadCloud className="w-5 h-5" />
                </div>
                <p className="text-sm font-medium text-slate-700">
                  {isDragging ? (
                    <span className="text-blue-600">松开鼠标即可添加合同文件</span>
                  ) : (
                    <>
                      <span className="text-blue-600 group-hover:underline">点击选择文件</span>
                      <span className="text-slate-500 font-normal">，或将合同拖到此处</span>
                    </>
                  )}
                </p>
                <div className="flex items-center gap-1.5 mt-2">
                  <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-600 border border-blue-100 text-[11px] font-medium font-mono">
                    DOC
                  </span>
                  <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-600 border border-blue-100 text-[11px] font-medium font-mono">
                    DOCX
                  </span>
                  <span className="px-2 py-0.5 rounded bg-red-50 text-red-600 border border-red-100 text-[11px] font-medium font-mono">
                    PDF
                  </span>
                  <span className="text-[11px] text-slate-400 ml-0.5">最大 30MB</span>
                </div>
              </div>
            ) : (
              <div
                className={`rounded-xl border p-3.5 transition-all ${
                  isDragging
                    ? 'border-2 border-dashed border-blue-500 bg-blue-50/80 ring-4 ring-blue-500/10'
                    : 'border-slate-200 bg-slate-50/70 hover:border-slate-300'
                }`}
              >
                <div className="flex items-center gap-3">
                  <div
                    className={`w-10 h-10 rounded-lg border flex items-center justify-center shrink-0 ${
                      /\.pdf$/i.test(file.name)
                        ? 'bg-red-50 text-red-600 border-red-100'
                        : 'bg-blue-50 text-blue-600 border-blue-100'
                    }`}
                  >
                    <FileText className="w-5 h-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-slate-800 truncate" title={file.name}>
                      {file.name}
                    </div>
                    <div className="flex items-center gap-2 mt-0.5 text-[11px] text-slate-500">
                      <span className="font-mono uppercase font-medium">
                        {getContractFileBadge(file.name)}
                      </span>
                      <span className="text-slate-300">·</span>
                      <span className="font-mono">{formatFileSize(file.size)}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={uploading}
                      onClick={() => fileInputRef.current?.click()}
                      className="px-2.5 py-1.5 sm:py-1 rounded-md border border-slate-200 bg-white text-slate-600 hover:text-blue-600 hover:border-blue-300 text-xs font-medium transition disabled:opacity-40"
                    >
                      更换
                    </button>
                    <button
                      type="button"
                      disabled={uploading}
                      onClick={handleClearFile}
                      title="移除文件"
                      className="p-1.5 rounded-md text-slate-400 hover:text-red-600 hover:bg-red-50 transition disabled:opacity-40"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            )}

            {uploadError && (
              <div className="mt-2.5 flex items-start gap-2 px-3 py-2.5 rounded-lg bg-red-50 text-red-700 border border-red-200/80 text-xs">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{uploadError}</span>
              </div>
            )}
          </div>

          {/* 合同基础信息 */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">合同标题</label>
              <input
                value={title}
                disabled={uploading}
                onChange={e => setTitle(e.target.value)}
                placeholder="自动读取文件名"
                className={inputClass}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">合同编号</label>
              <input
                value={contractNo}
                disabled={uploading}
                onChange={e => setContractNo(e.target.value)}
                placeholder="留空自动生成"
                className={inputClass}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">甲方</label>
              <input
                value={partyA}
                disabled={uploading}
                onChange={e => setPartyA(e.target.value)}
                placeholder="可选，如采购方名称"
                className={inputClass}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">乙方</label>
              <input
                value={partyB}
                disabled={uploading}
                onChange={e => setPartyB(e.target.value)}
                placeholder="可选，如供应方名称"
                className={inputClass}
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">合同金额</label>
              <input
                value={amount}
                disabled={uploading}
                onChange={e => setAmount(e.target.value)}
                placeholder="可选，如 ¥33,420"
                className={inputClass}
              />
            </div>
          </div>
        </form>

        {/* 固定吸底提交栏 */}
        <div className="px-5 sm:px-6 py-3.5 bg-slate-50/80 border-t border-slate-100 flex items-center justify-end gap-2.5 shrink-0 pb-safe">
          <button
            type="button"
            onClick={onClose}
            disabled={uploading}
            className="px-4 py-2 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50 transition disabled:opacity-50"
          >
            取消
          </button>
          <button
            type="submit"
            form="upload-contract-form"
            disabled={uploading || !file}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-sm transition disabled:opacity-50"
          >
            {uploading ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                转档解析中...
              </>
            ) : (
              <>
                <FileUp className="w-3.5 h-3.5" />
                上传并进入盖章工作台
              </>
            )}
          </button>
        </div>
      </div>
    </ModalPortal>
  );
}
