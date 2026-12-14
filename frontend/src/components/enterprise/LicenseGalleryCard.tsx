import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Download,
  FileImage,
  ImagePlus,
  Loader2,
  ShieldCheck,
  Trash2,
  Upload,
  X,
  ZoomIn,
} from 'lucide-react';
import { api } from '../../api/client';
import type { EnterpriseLicenseItem } from '../../types/api';
import { ConfirmDialog, ModalPortal, useToast } from '../ui/Feedback';

const LICENSE_LABEL_PRESETS = ['营业执照正本', '营业执照副本', '开户许可证', '一般纳税人证明'];
const MAX_LICENSES = 10;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const ACCEPTED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDate(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('zh-CN');
}

interface Props {
  licenses: EnterpriseLicenseItem[];
  isOwner: boolean;
  onUploaded: (item: EnterpriseLicenseItem) => void;
  onDeleted: (licenseId: string) => void;
}

export const LicenseGalleryCard: React.FC<Props> = ({ licenses, isOwner, onUploaded, onDeleted }) => {
  const { showToast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [uploadOpen, setUploadOpen] = useState(false);
  const [label, setLabel] = useState('营业执照正本');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewObjectUrl, setPreviewObjectUrl] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');

  const [viewing, setViewing] = useState<EnterpriseLicenseItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<EnterpriseLicenseItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!selectedFile) {
      setPreviewObjectUrl(null);
      return;
    }
    const url = URL.createObjectURL(selectedFile);
    setPreviewObjectUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [selectedFile]);

  function openUploadModal() {
    const hasOriginal = licenses.some(item => item.label === '营业执照正本');
    setLabel(hasOriginal ? '营业执照副本' : '营业执照正本');
    setSelectedFile(null);
    setUploadError('');
    setDragActive(false);
    setUploadOpen(true);
  }

  function handlePickFile(file: File | null | undefined) {
    if (!file) return;
    setUploadError('');
    if (file.type && !ACCEPTED_TYPES.has(file.type)) {
      setUploadError('仅支持 JPG、PNG、WebP 格式的证照图片');
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setUploadError('单张图片大小不能超过 10MB');
      return;
    }
    setSelectedFile(file);
  }

  async function handleUpload(e: React.FormEvent) {
    e.preventDefault();
    if (!isOwner || uploading) return;
    if (!selectedFile) {
      setUploadError('请先选择要上传的营业执照或证照图片');
      return;
    }

    setUploading(true);
    setUploadError('');
    try {
      const created = await api.uploadEnterpriseLicense(selectedFile, label.trim() || '营业执照');
      onUploaded(created);
      setUploadOpen(false);
      showToast(`已上传「${created.label}」`, 'success');
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : '上传证照图片失败');
    } finally {
      setUploading(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await api.deleteEnterpriseLicense(deleteTarget.id);
      const removedId = deleteTarget.id;
      const removedLabel = deleteTarget.label;
      setDeleteTarget(null);
      if (viewing?.id === removedId) setViewing(null);
      onDeleted(removedId);
      showToast(`已删除「${removedLabel}」`, 'info');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '删除证照图片失败', 'error');
    } finally {
      setDeleting(false);
    }
  }

  const inputClass =
    'w-full px-3 py-2 sm:py-1.5 rounded-lg border border-slate-200 bg-white text-base sm:text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 transition';

  return (
    <div className="bg-white border border-slate-200/90 rounded-2xl p-5 shadow-sm shadow-slate-900/[0.02] space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-3 border-b border-slate-100">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold text-slate-900">营业执照与企业证照</h2>
            <span className="px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-500 text-[10px] font-mono">
              {licenses.length} / {MAX_LICENSES}
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5 flex items-center gap-1 flex-wrap">
            <span>支持上传营业执照正副本、开户许可证等图片，按租户密钥加密存储，企业成员可随时预览或下载原图。</span>
          </p>
        </div>

        {isOwner && licenses.length < MAX_LICENSES && (
          <button
            type="button"
            onClick={openUploadModal}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-sm shrink-0 transition"
          >
            <ImagePlus className="w-3.5 h-3.5" />
            上传证照图片
          </button>
        )}
      </div>

      {licenses.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 py-8 px-4 text-center space-y-2.5">
          <div className="w-10 h-10 rounded-xl bg-white border border-slate-200/80 text-slate-400 flex items-center justify-center mx-auto">
            <FileImage className="w-5 h-5" />
          </div>
          <div className="text-xs text-slate-500">
            {isOwner
              ? '暂未上传营业执照等企业证照图片，支持 JPG / PNG / WebP（单张不超过 10MB）。'
              : '企业管理员暂未上传营业执照或相关证照图片。'}
          </div>
          {isOwner && (
            <button
              type="button"
              onClick={openUploadModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-white border border-slate-200 hover:border-blue-300 text-blue-600 text-xs font-semibold shadow-sm transition"
            >
              <Upload className="w-3.5 h-3.5" />
              上传营业执照
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
          {licenses.map(item => {
            const previewSrc = api.enterpriseLicenseUrl(item.id, false);
            const downloadHref = api.enterpriseLicenseUrl(item.id, true);
            return (
              <div
                key={item.id}
                className="group rounded-xl border border-slate-200/90 bg-white overflow-hidden flex flex-col hover:border-blue-300/90 hover:shadow-sm transition"
              >
                <button
                  type="button"
                  onClick={() => setViewing(item)}
                  className="relative aspect-[16/10] w-full bg-slate-50 border-b border-slate-100 overflow-hidden flex items-center justify-center"
                >
                  <img
                    src={previewSrc}
                    alt={item.label}
                    loading="lazy"
                    className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-200"
                  />
                  <span className="absolute inset-0 bg-slate-900/0 group-hover:bg-slate-900/25 transition-colors flex items-center justify-center">
                    <span className="opacity-0 group-hover:opacity-100 transition-opacity inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-900/75 text-white text-[11px] font-medium">
                      <ZoomIn className="w-3 h-3" />
                      查看大图
                    </span>
                  </span>
                </button>

                <div className="p-3 flex-1 flex flex-col justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 truncate" title={item.label}>
                      {item.label}
                    </div>
                    <div className="text-[11px] text-slate-400 truncate mt-0.5" title={item.original_filename}>
                      {formatBytes(item.file_size)}
                      {item.uploaded_at ? ` · ${formatDate(item.uploaded_at)}` : ''}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-1.5 pt-2 border-t border-slate-100">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setViewing(item)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-50 hover:bg-blue-50 text-slate-600 hover:text-blue-700 text-[11px] font-medium transition"
                      >
                        <ZoomIn className="w-3 h-3" />
                        预览
                      </button>
                      <a
                        href={downloadHref}
                        download={item.original_filename}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-50 hover:bg-blue-50 text-slate-600 hover:text-blue-700 text-[11px] font-medium transition"
                      >
                        <Download className="w-3 h-3" />
                        下载
                      </a>
                    </div>
                    {isOwner && (
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(item)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition"
                        title="删除证照图片"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 上传证照弹窗 */}
      <ModalPortal open={uploadOpen} onClose={() => !uploading && setUploadOpen(false)} closeDisabled={uploading}>
        <div className="animate-modal bg-white rounded-2xl max-w-lg w-full max-h-[90dvh] flex flex-col shadow-2xl border border-slate-200/90 overflow-hidden my-auto">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between shrink-0">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
                <ImagePlus className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-semibold text-sm sm:text-base text-slate-900">上传企业证照图片</h3>
                <p className="text-[11px] text-slate-500">支持 JPG / PNG / WebP，单张不超过 10MB，租户独立加密存储</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => !uploading && setUploadOpen(false)}
              className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <form
            id="upload-license-form"
            onSubmit={handleUpload}
            className="flex-1 overflow-y-auto thin-scrollbar p-5 space-y-4 text-xs"
          >
            <div>
              <label className="block font-medium text-slate-700 mb-1">
                证照名称 <span className="text-red-500">*</span>
              </label>
              <div className="flex flex-wrap gap-1.5 mb-2">
                {LICENSE_LABEL_PRESETS.map(preset => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setLabel(preset)}
                    className={`px-2.5 py-1 rounded-lg border text-[11px] transition ${
                      label === preset
                        ? 'border-blue-400 bg-blue-50 text-blue-700 font-medium'
                        : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
              <input
                required
                value={label}
                onChange={e => setLabel(e.target.value)}
                placeholder="例如：营业执照正本、开户许可证"
                maxLength={60}
                className={inputClass}
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">
                证照图片 <span className="text-red-500">*</span>
              </label>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={e => {
                  handlePickFile(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />

              <div
                onClick={() => fileInputRef.current?.click()}
                onDragOver={e => {
                  e.preventDefault();
                  setDragActive(true);
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={e => {
                  e.preventDefault();
                  setDragActive(false);
                  handlePickFile(e.dataTransfer.files?.[0]);
                }}
                className={`cursor-pointer rounded-xl border-2 border-dashed p-4 text-center transition ${
                  dragActive
                    ? 'border-blue-500 bg-blue-50/50'
                    : 'border-slate-200 bg-slate-50/60 hover:border-blue-300 hover:bg-blue-50/20'
                }`}
              >
                {previewObjectUrl && selectedFile ? (
                  <div className="space-y-2.5">
                    <div className="max-h-52 overflow-hidden rounded-lg border border-slate-200 bg-white flex items-center justify-center">
                      <img
                        src={previewObjectUrl}
                        alt="待上传预览"
                        className="max-h-52 w-auto object-contain"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600 px-1">
                      <span className="truncate font-medium">{selectedFile.name}</span>
                      <span className="font-mono text-slate-400 shrink-0">
                        {formatBytes(selectedFile.size)} · 点击更换
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="py-5 space-y-2">
                    <div className="w-10 h-10 rounded-xl bg-white border border-slate-200/80 text-blue-600 flex items-center justify-center mx-auto">
                      <Upload className="w-5 h-5" />
                    </div>
                    <div className="text-slate-700 font-medium">点击选择或拖拽证照图片到此处</div>
                    <div className="text-[11px] text-slate-400">支持 JPG、PNG、WebP 格式，原图无损保存（≤ 10MB）</div>
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-emerald-50/70 border border-emerald-200/70 text-[11px] text-emerald-700">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>图片将使用当前企业租户独立密钥（AES-256-GCM）加密存储，跨租户完全隔离。</span>
            </div>

            {uploadError && (
              <div className="flex items-start gap-2 px-3 py-2.5 rounded-lg bg-red-50 text-red-700 border border-red-200">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{uploadError}</span>
              </div>
            )}
          </form>

          <div className="px-5 py-3.5 bg-slate-50/80 border-t border-slate-100 flex justify-end gap-2 shrink-0 pb-safe">
            <button
              type="button"
              disabled={uploading}
              onClick={() => setUploadOpen(false)}
              className="px-3.5 py-2 sm:py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-medium"
            >
              取消
            </button>
            <button
              type="submit"
              form="upload-license-form"
              disabled={uploading || !selectedFile}
              className="inline-flex items-center gap-1.5 px-4 py-2 sm:py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-50"
            >
              {uploading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {uploading ? '正在上传...' : '确认上传'}
            </button>
          </div>
        </div>
      </ModalPortal>

      {/* 大图预览弹窗 */}
      <ModalPortal open={Boolean(viewing)} onClose={() => setViewing(null)} zIndexClass="z-[65]">
        {viewing && (
          <div className="animate-modal bg-white rounded-2xl max-w-4xl w-full max-h-[92dvh] flex flex-col shadow-2xl border border-slate-200/90 overflow-hidden my-auto">
            <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <h3 className="font-semibold text-sm text-slate-900 truncate">{viewing.label}</h3>
                <p className="text-[11px] text-slate-500 truncate mt-0.5">
                  {viewing.original_filename} · {formatBytes(viewing.file_size)}
                  {viewing.uploaded_at ? ` · 上传于 ${formatDate(viewing.uploaded_at)}` : ''}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={api.enterpriseLicenseUrl(viewing.id, true)}
                  download={viewing.original_filename}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition"
                >
                  <Download className="w-3.5 h-3.5" />
                  下载原图
                </a>
                <button
                  type="button"
                  onClick={() => setViewing(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-auto bg-slate-950/5 p-4 flex items-center justify-center">
              <img
                src={api.enterpriseLicenseUrl(viewing.id, false)}
                alt={viewing.label}
                className="max-h-[74dvh] max-w-full object-contain rounded-lg shadow-sm bg-white"
              />
            </div>
          </div>
        )}
      </ModalPortal>

      {/* 删除确认框 */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="确认删除该企业证照图片？"
        description={
          deleteTarget
            ? `将永久删除「${deleteTarget.label}」（${deleteTarget.original_filename}）及其加密原图文件，删除后不可恢复。`
            : ''
        }
        confirmLabel="确认删除"
        danger
        loading={deleting}
        onConfirm={confirmDelete}
        onCancel={() => !deleting && setDeleteTarget(null)}
      />
    </div>
  );
};
