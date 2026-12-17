import { useEffect, useRef } from 'react';
import { ChevronDown, Download, Eye, FileText, Stamp, X } from 'lucide-react';
import { resolveApiUrl } from '../../api/client';
import type { ContractFileItem, ContractItem } from '../../types/api';
import { contractFiles, formatDate, formatFileSize, statusLabels } from './contractData';

const badgeColors = {
  stamped: 'bg-[#e6f8f1] text-[#008860] before:bg-[#0eb780]',
  ready: 'bg-[#fff4df] text-[#b96400] before:bg-[#f9a217]',
  converting: 'bg-blue-50 text-blue-700 before:bg-blue-500',
  failed: 'bg-rose-50 text-rose-700 before:bg-rose-500',
  void: 'bg-slate-100 text-slate-600 before:bg-slate-400',
};

export function StatusBadge({ status }: { status: ContractItem['status'] }) {
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium before:size-1.5 before:rounded-full ${badgeColors[status]}`}>
      {statusLabels[status]}
    </span>
  );
}

export function FileIcon({ file }: { file?: ContractFileItem }) {
  if (!file) return <FileText className="size-7 shrink-0 text-slate-400" />;
  const word = /\.docx?$/i.test(file.original_filename);
  return (
    <svg viewBox="0 0 32 36" className="w-[29px] shrink-0" role="img" aria-label={word ? 'Word' : 'PDF'}>
      <path d="M7 1.5h12L29 11v20.5a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3v-27a3 3 0 0 1 3-3Z" fill={word ? '#e8f1ff' : '#fff0ee'} stroke={word ? '#c9ddff' : '#ffd5d0'} />
      <path d="M19 1v7a3 3 0 0 0 3 3h7.5Z" fill={word ? '#9fc4ff' : '#ffaba5'} />
      <rect x="1" y="14" width={word ? 19 : 25} height="15" rx="3" fill={word ? '#367af2' : '#f4635e'} />
      <text x={word ? 10.5 : 13.5} y="25" fill="white" textAnchor="middle" fontFamily="Arial, sans-serif" fontSize={word ? 10 : 8.5} fontWeight="bold">
        {word ? 'W' : 'PDF'}
      </text>
    </svg>
  );
}

function FileVersion({ file, label }: { file: ContractFileItem; label: string }) {
  return (
    <a
      href={resolveApiUrl(file.download_url)}
      aria-label={`下载${label}`}
      title={file.original_filename}
      className="group mb-2 flex items-center gap-3 rounded-lg border border-slate-200 p-3 hover:border-blue-300 hover:bg-blue-50/40"
    >
      <FileIcon file={file} />
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-medium">
          {label}
          {file.page_count > 0 && <span className="ml-2 text-xs font-normal text-slate-500">{file.page_count} 页</span>}
        </p>
        <p className="mt-0.5 text-xs text-slate-500">{formatDate(file.created_at)} · {formatFileSize(file.file_size)}</p>
      </div>
      <Download className="size-4 text-slate-500 group-hover:text-blue-600" />
    </a>
  );
}

interface DetailsProps {
  contract: ContractItem;
  canOperate: boolean;
  onClose: () => void;
  onOpenStudio: (contract: ContractItem) => void;
}

export function ContractDetails({ contract, canOperate, onClose, onOpenStudio }: DetailsProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { source, signed, pdf } = contractFiles(contract);
  const history = contract.files.filter(file => file.stage === 'stamped_pdf' && file.id !== signed?.id).reverse();

  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);

  const fields = [
    ['合同编号', contract.contract_no],
    ['甲方', contract.party_a],
    ['乙方', contract.party_b],
    ['合同金额', contract.amount],
    ['上传时间', formatDate(contract.created_at)],
    ['更新时间', formatDate(contract.updated_at)],
  ];
  return (
    <dialog
      ref={dialog}
      aria-labelledby="contract-details-title"
      onCancel={onClose}
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
      className="m-0 ml-auto h-dvh max-h-none w-[480px] max-w-full bg-white p-0 text-slate-800 shadow-2xl backdrop:bg-slate-950/30"
    >
      <div className="flex h-full flex-col text-sm">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 sm:px-6">
          <h2 id="contract-details-title" className="text-base font-semibold">合同详情</h2>
          <button type="button" aria-label="关闭合同详情" className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100" onClick={onClose}><X size={18} /></button>
        </div>
        <div className="flex-1 overflow-y-auto p-5 thin-scrollbar sm:p-6">
          <div className="flex items-start gap-3">
            <FileIcon file={source} />
            <div className="min-w-0 space-y-2">
              <h3 className="break-words text-base font-semibold">{contract.title}</h3>
              <StatusBadge status={contract.status} />
            </div>
          </div>
          {contract.status === 'failed' && contract.error_message && <p className="mt-3 break-words text-red-600">{contract.error_message}</p>}
          <dl className="my-6 grid grid-cols-[5em_1fr] gap-x-4 gap-y-4 border-y border-slate-100 py-5 text-[13px]">
            {fields.map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="text-slate-500">{label}</dt>
                <dd className="min-w-0 break-words">{value || '—'}</dd>
              </div>
            ))}
          </dl>
          <h3 className="mb-3 font-semibold">文件版本</h3>
          {source && <FileVersion file={source} label="合同原件" />}
          {pdf && <FileVersion file={pdf} label="定版 PDF" />}
          {signed && <FileVersion file={signed} label="已盖章成品" />}
          {history.length > 0 && (
            <details className="group/history">
              <summary className="mb-2 flex cursor-pointer list-none items-center gap-2 py-1.5 text-[13px] font-medium text-slate-600 hover:text-blue-600">
                <ChevronDown size={15} className="transition-transform group-open/history:rotate-180" />
                历史签发版本（{history.length}）
              </summary>
              {history.map((file, i) => <FileVersion key={file.id} file={file} label={`第 ${history.length - i} 次签发`} />)}
            </details>
          )}
        </div>
        {pdf && (
          <div className="flex justify-end gap-3 border-t border-slate-200 p-5">
            {signed && <a className="ledger-button" href={resolveApiUrl(signed.download_url)}><Download size={16} /> 下载成品</a>}
            <button type="button" className="ledger-button ledger-primary" onClick={() => onOpenStudio(contract)}>
              {canOperate ? <Stamp size={16} /> : <Eye size={16} />}
              {!canOperate ? '预览合同' : signed ? '重新盖章' : '去盖章'}
            </button>
          </div>
        )}
      </div>
    </dialog>
  );
}
