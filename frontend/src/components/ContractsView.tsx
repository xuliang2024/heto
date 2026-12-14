import React, { useEffect, useState } from 'react';
import { Download, Loader2, Upload } from 'lucide-react';
import { StatusFilters, type StatusFilter } from './contracts/StatusFilters';
import { ContractList } from './contracts/ContractList';
import { UploadContractDialog } from './contracts/UploadContractDialog';
import { exportLedger } from './contracts/contractData';
import './contracts/ledger.css';
import { api } from '../api/client';
import type { ContractItem, ContractStatusCounts } from '../types/api';
import { ConfirmDialog, useToast } from './ui/Feedback';
import { DEFAULT_PAGE_SIZE, Pagination } from './ui/Pagination';

interface Props {
  userRole: string;
  onRefresh: () => Promise<void>;
  onOpenStudio: (contract: ContractItem) => void;
}

export const ContractsView: React.FC<Props> = ({ userRole, onRefresh, onOpenStudio }) => {
  const { showToast } = useToast();
  const canOperate = userRole !== 'viewer';
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState<{
    q: string;
    status: StatusFilter;
    page: number;
    pageSize: number;
  }>({
    q: '',
    status: 'all',
    page: 1,
    pageSize: DEFAULT_PAGE_SIZE,
  });
  const [items, setItems] = useState<ContractItem[]>([]);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState<ContractStatusCounts | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [reloadTick, setReloadTick] = useState(0);

  const [showUpload, setShowUpload] = useState(false);
  const [exporting, setExporting] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<ContractItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  // 搜索词防抖后同步到服务端查询并回到第 1 页
  useEffect(() => {
    const trimmed = search.trim();
    if (trimmed === query.q) return;
    const timer = window.setTimeout(() => {
      setQuery(prev => (prev.q === trimmed ? prev : { ...prev, q: trimmed, page: 1 }));
    }, 250);
    return () => window.clearTimeout(timer);
  }, [search, query.q]);

  // 服务端分页拉取合同台账
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError('');
    api
      .listContractsPage({
        q: query.q || undefined,
        status: query.status,
        page: query.page,
        page_size: query.pageSize,
        signal: controller.signal,
      })
      .then(res => {
        if (controller.signal.aborted) return;
        setItems(res.items);
        setTotal(res.total);
        setCounts(res.counts);
        if (res.page !== query.page) {
          setQuery(prev => (prev.page === res.page ? prev : { ...prev, page: res.page }));
        }
      })
      .catch(err => {
        if (controller.signal.aborted) return;
        setLoadError(err instanceof Error ? err.message : '加载合同列表失败');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [query.q, query.status, query.page, query.pageSize, reloadTick]);

  function handleStatusChange(nextStatus: StatusFilter) {
    setQuery(prev => ({ ...prev, status: nextStatus, page: 1 }));
  }

  function handlePageChange(nextPage: number) {
    setQuery(prev => ({ ...prev, page: nextPage }));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function handlePageSizeChange(nextSize: number) {
    setQuery(prev => ({ ...prev, pageSize: nextSize, page: 1 }));
  }

  function handleClearSearch() {
    setSearch('');
    setQuery(prev => (prev.q === '' ? prev : { ...prev, q: '', page: 1 }));
  }

  function handleResetFilters() {
    setSearch('');
    setQuery(prev => ({ ...prev, q: '', status: 'all', page: 1 }));
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.deleteContract(deleteTarget.id);
      if (items.length === 1 && query.page > 1) {
        setQuery(prev => ({ ...prev, page: Math.max(1, prev.page - 1) }));
      } else {
        setReloadTick(t => t + 1);
      }
      await onRefresh();
      showToast(`已删除合同「${deleteTarget.title}」`, 'info');
      setDeleteTarget(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '删除合同失败', 'error');
    } finally {
      setDeleting(false);
    }
  }

  async function handleExport() {
    setExporting(true);
    try {
      const results = await api.listContracts(query.q, query.status);
      if (results.length) {
        exportLedger(results);
        showToast(`已导出 ${results.length} 条合同记录`, 'success');
      } else {
        showToast('没有可导出的合同记录', 'info');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '导出台账失败', 'error');
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1640px] space-y-3 p-3 sm:space-y-5 sm:p-6 xl:px-8 xl:pt-7">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-xl font-semibold tracking-tight text-[#14213b] sm:text-2xl">合同台账</h1>
        <div className="flex items-center gap-2 sm:gap-3">
          <button
            type="button"
            className="ledger-button"
            disabled={loading || exporting || !!loadError || !total || query.q !== search.trim()}
            title="将当前筛选结果的全部记录导出为 CSV"
            aria-label="导出台账"
            onClick={handleExport}
          >
            {exporting ? <Loader2 className="animate-spin" size={16} /> : <Download size={16} />}
            <span>导出<span className="hidden sm:inline">台账</span></span>
          </button>
          {canOperate && (
            <button type="button" className="ledger-button ledger-primary" onClick={() => setShowUpload(true)}>
              <Upload size={16} /> 上传合同
            </button>
          )}
        </div>
      </div>
      <StatusFilters value={query.status} counts={counts} onChange={handleStatusChange} />
      <section className="ledger-panel" aria-label="合同台账记录">
        <ContractList
          items={items}
          total={total}
          loading={loading}
          error={loadError}
          search={search}
          canOperate={canOperate}
          filtered={!!query.q || query.status !== 'all'}
          onSearch={value => value ? setSearch(value) : handleClearSearch()}
          onReset={handleResetFilters}
          onRefresh={() => setReloadTick(t => t + 1)}
          onUpload={() => setShowUpload(true)}
          onDelete={setDeleteTarget}
          onOpenStudio={onOpenStudio}
        />
        {!loadError && (
          <Pagination
            variant="embedded"
            page={query.page}
            pageSize={query.pageSize}
            total={total}
            loading={loading}
            onPageChange={handlePageChange}
            onPageSizeChange={handlePageSizeChange}
          />
        )}
      </section>

      {/* 删除确认弹窗 */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="确认删除该合同？"
        description={
          deleteTarget
            ? `将永久移除「${deleteTarget.title}」（${deleteTarget.contract_no}）及其关联原件与定版文件，已生成的不可变用印审计日志将按合规要求继续保留。`
            : ''
        }
        confirmLabel="确认删除"
        danger
        loading={deleting}
        onConfirm={confirmDelete}
        onCancel={() => !deleting && setDeleteTarget(null)}
      />

      {showUpload && (
        <UploadContractDialog
          onClose={() => setShowUpload(false)}
          onRefresh={onRefresh}
          onOpenStudio={onOpenStudio}
        />
      )}
    </div>
  );
};
