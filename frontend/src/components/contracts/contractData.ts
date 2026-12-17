import type { ContractItem } from '../../types/api';

export const CONTRACT_ACCEPT = '.doc,.docx,.pdf';
export const CONTRACT_FILE_RE = /\.(docx?|pdf)$/i;
export const CONTRACT_MAX_BYTES = 30 * 1024 * 1024;

export function isFileDragEvent(dt: DataTransfer | null): boolean {
  if (!dt) return false;
  if (Array.from(dt.types || []).includes('Files')) return true;
  if (dt.items && Array.from(dt.items).some(item => item.kind === 'file')) return true;
  return Boolean(dt.files && dt.files.length > 0);
}

export function setSafeCopyDropEffect(dt: DataTransfer | null): void {
  if (!dt) return;
  const allowed = dt.effectAllowed;
  if (!allowed || allowed === 'all' || allowed === 'uninitialized' || allowed.toLowerCase().includes('copy')) {
    dt.dropEffect = 'copy';
  }
}

export function extractDroppedFile(dt: DataTransfer | null): File | null {
  if (!dt) return null;
  if (dt.files && dt.files.length > 0) return dt.files[0];
  if (dt.items) {
    for (const item of Array.from(dt.items)) {
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f) return f;
      }
    }
  }
  return null;
}

export function getContractFileBadge(filename: string): 'PDF' | 'DOC' | 'DOCX' {
  if (/\.pdf$/i.test(filename)) return 'PDF';
  if (/\.doc$/i.test(filename)) return 'DOC';
  return 'DOCX';
}

export const statusLabels: Record<ContractItem['status'], string> = {
  ready: '待盖章', stamped: '已签发', converting: '转档中', failed: '转档失败', void: '已作废',
};

export function contractFiles(contract: ContractItem) {
  const { files, source_file_id, converted_file_id, stamped_file_id } = contract;
  return {
    source: files.find(f => f.id === source_file_id) ?? files.find(f => f.stage === 'source'),
    pdf: files.find(f => f.id === converted_file_id) ?? files.find(f => f.stage === 'converted_pdf'),
    signed: files.find(f => f.id === stamped_file_id) ?? [...files].reverse().find(f => f.stage === 'stamped_pdf'),
  };
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const dateTime = new Intl.DateTimeFormat('sv-SE', {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function formatDate(value: string) {
  return dateTime.format(new Date(value));
}

// Quote embedded separators/line breaks and prevent spreadsheet formula evaluation.
function csvCell(value: string) {
  const safe = /^\s*[=+@-]|^[\t\r\n]/.test(value) ? "'" + value : value;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export function exportLedger(contracts: ContractItem[]) {
  const rows = [
    ['合同名称', '合同编号', '甲方', '乙方', '合同金额', '状态', '页数', '上传时间', '更新时间'],
    ...contracts.map(c => [
      c.title, c.contract_no, c.party_a, c.party_b, c.amount, statusLabels[c.status],
      String(c.page_count), formatDate(c.created_at), formatDate(c.updated_at),
    ]),
  ];
  const csv = rows.map(row => row.map(csvCell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `合同台账-${dateTime.format(new Date()).slice(0, 10)}.csv`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
