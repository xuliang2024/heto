import React, { useEffect, useState } from 'react';
import { AlertCircle, Check, Copy, Download, Eye, Loader2, Search, ShieldCheck, X } from 'lucide-react';
import { api, resolveApiUrl } from '../api/client';
import type { AuditLogItem, AuditLogModeCounts } from '../types/api';
import { ModalPortal, useToast } from './ui/Feedback';
import { DEFAULT_PAGE_SIZE, Pagination } from './ui/Pagination';

interface PayloadStamp {
  page?: number;
  cx_ratio?: number;
  cy_ratio?: number;
  angle_deg?: number;
  seal_id?: string;
}

interface PayloadSeam {
  enabled?: boolean;
  side?: string;
  y_ratio?: number;
  skip_first_page?: boolean;
}

const EMPTY_COUNTS: AuditLogModeCounts = { all: 0, flattened_image: 0, vector_overlay: 0 };

export const AuditView: React.FC = () => {
  const { showToast } = useToast();
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState<{
    q: string;
    outputMode: 'all' | 'flattened_image' | 'vector_overlay';
    page: number;
    pageSize: number;
  }>({
    q: '',
    outputMode: 'all',
    page: 1,
    pageSize: DEFAULT_PAGE_SIZE,
  });
  const [items, setItems] = useState<AuditLogItem[]>([]);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState<AuditLogModeCounts>(EMPTY_COUNTS);
  const [loading, setLoading] = useState(true);
  const [initialized, setInitialized] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [reloadTick, setReloadTick] = useState(0);

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [detailLog, setDetailLog] = useState<AuditLogItem | null>(null);

  useEffect(() => {
    const trimmed = search.trim();
    if (trimmed === query.q) return;
    const timer = window.setTimeout(() => {
      setQuery(prev => (prev.q === trimmed ? prev : { ...prev, q: trimmed, page: 1 }));
    }, 250);
    return () => window.clearTimeout(timer);
  }, [search, query.q]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError('');
    api
      .listAuditLogsPage({
        q: query.q || undefined,
        output_mode: query.outputMode,
        page: query.page,
        page_size: query.pageSize,
        signal: controller.signal,
      })
      .then(res => {
        if (controller.signal.aborted) return;
        setItems(res.items);
        setTotal(res.total);
        setCounts(res.counts);
        setInitialized(true);
        if (res.page !== query.page) {
          setQuery(prev => (prev.page === res.page ? prev : { ...prev, page: res.page }));
        }
      })
      .catch(err => {
        if (controller.signal.aborted) return;
        setLoadError(err instanceof Error ? err.message : '加载审计日志失败');
        setInitialized(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [query.q, query.outputMode, query.page, query.pageSize, reloadTick]);

  function handleModeChange(nextMode: 'all' | 'flattened_image' | 'vector_overlay') {
    setQuery(prev => ({ ...prev, outputMode: nextMode, page: 1 }));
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
    setQuery(prev => ({ ...prev, q: '', outputMode: 'all', page: 1 }));
  }

  async function handleCopySha(id: string, sha: string) {
    try {
      await navigator.clipboard.writeText(sha);
      setCopiedId(id);
      showToast('完整 SHA-256 指纹已复制', 'success');
      window.setTimeout(() => setCopiedId(prev => (prev === id ? null : prev)), 1800);
    } catch {
      showToast('复制失败，请手动选中复制', 'error');
    }
  }

  const detailStamps: PayloadStamp[] = Array.isArray(detailLog?.stamp_payload?.stamps)
    ? (detailLog!.stamp_payload.stamps as PayloadStamp[])
    : [];
  const detailSeam: PayloadSeam | null =
    detailLog?.stamp_payload?.seam && typeof detailLog.stamp_payload.seam === 'object'
      ? (detailLog.stamp_payload.seam as PayloadSeam)
      : null;

  return (
    <div className="flex-1 p-3.5 sm:p-6 max-w-7xl w-full mx-auto space-y-4 sm:space-y-5">
      {/* 页头 */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
        <div>
          <h1 className="text-base sm:text-lg font-semibold text-slate-900 tracking-tight">不可变用印审计日志</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            数据库底层强制 Append-only（禁止修改与删除），永久留存成品 SHA-256 指纹与落章坐标快照。
          </p>
        </div>
        <span className="self-start sm:self-auto inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-50 border border-emerald-200/90 text-emerald-700 text-xs font-medium whitespace-nowrap">
          <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
          多租户 RLS + 防篡改审计已生效
        </span>
      </div>

      {/* 筛选与检索条 */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 bg-white border border-slate-200/90 rounded-2xl p-2.5 sm:p-3 shadow-sm shadow-slate-900/[0.02]">
        <div className="flex items-center gap-1 bg-slate-100/90 p-1 rounded-xl text-xs font-medium overflow-x-auto no-scrollbar">
          {(
            [
              { key: 'all', label: '全部记录', count: counts.all },
              { key: 'flattened_image', label: '防篡改合成', count: counts.flattened_image },
              { key: 'vector_overlay', label: '保留文字层', count: counts.vector_overlay },
            ] as const
          ).map(t => {
            const active = query.outputMode === t.key;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => handleModeChange(t.key)}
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

        <div className="relative w-full sm:flex-1 sm:min-w-[220px] sm:max-w-sm">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="搜索合同名称、操作人、IP 或 SHA-256..."
            className="w-full pl-8 pr-8 py-2 sm:py-1.5 rounded-xl border border-slate-200 text-base sm:text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 transition"
          />
          {loading && initialized && !search && (
            <Loader2 className="w-3.5 h-3.5 text-blue-500 animate-spin absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          )}
          {search && (
            <button
              type="button"
              onClick={handleClearSearch}
              aria-label="清空搜索"
              className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-slate-400 hover:text-slate-600 hover:bg-slate-100"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {loadError && (
        <div className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-2xl bg-red-50 border border-red-200/80 text-xs text-red-700">
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span className="truncate">{loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => setReloadTick(t => t + 1)}
            className="px-2.5 py-1 rounded-lg bg-white border border-red-200 text-red-700 font-medium hover:bg-red-100/60 shrink-0 transition"
          >
            重试
          </button>
        </div>
      )}

      {/* 手机端审计卡片视图（零横向滚动） */}
      <div className="md:hidden space-y-3">
        {!initialized && loading ? (
          <div className="bg-white border border-slate-200/90 rounded-2xl py-12 px-4 flex items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
            <span>正在加载审计日志...</span>
          </div>
        ) : (
          <div className={`space-y-3 transition-opacity ${loading ? 'opacity-60 pointer-events-none' : ''}`}>
            {items.map(log => {
          const isFlattened = log.output_mode === 'flattened_image';
          const copied = copiedId === log.id;
          return (
            <div
              key={log.id}
              className="bg-white border border-slate-200/90 rounded-2xl p-3.5 shadow-sm shadow-slate-900/[0.02] space-y-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="font-semibold text-sm text-slate-900 leading-snug line-clamp-2 flex-1">
                  {log.contract_title}
                </div>
                <span
                  className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-medium whitespace-nowrap shrink-0 ${
                    isFlattened
                      ? 'bg-blue-50/80 text-blue-700 border-blue-200/80'
                      : 'bg-slate-100 text-slate-700 border-slate-200/80'
                  }`}
                >
                  {isFlattened ? '防篡改合成' : '保留文字层'}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                <span className="font-mono">{new Date(log.created_at).toLocaleString('zh-CN')}</span>
                <span>
                  {log.operator_name} <span className="font-mono text-slate-400">({log.client_ip})</span>
                </span>
              </div>

              <div className="text-xs text-slate-700 bg-slate-50/80 rounded-xl px-3 py-2 border border-slate-100">
                {log.summary}
              </div>

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => handleCopySha(log.id, log.output_sha256)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-50 active:bg-blue-50 border border-slate-200 font-mono text-[11px] text-slate-600"
                >
                  <span>
                    {log.output_sha256.slice(0, 8)}…{log.output_sha256.slice(-6)}
                  </span>
                  {copied ? (
                    <Check className="w-3 h-3 text-emerald-600 shrink-0" />
                  ) : (
                    <Copy className="w-3 h-3 text-slate-400 shrink-0" />
                  )}
                </button>

                <div className="inline-flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setDetailLog(log)}
                    className="h-8 inline-flex items-center gap-1 px-2.5 rounded-lg border border-slate-200 bg-white active:bg-slate-50 font-medium text-xs text-slate-700"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    明细
                  </button>
                  <a
                    href={resolveApiUrl(log.download_url)}
                    className="h-8 inline-flex items-center gap-1 px-2.5 rounded-lg bg-blue-600 active:bg-blue-700 font-medium text-xs text-white shadow-sm"
                  >
                    <Download className="w-3.5 h-3.5" />
                    下载
                  </a>
                </div>
              </div>
            </div>
          );
        })}

            {items.length === 0 && (
              <div className="bg-white border border-slate-200/90 rounded-2xl py-12 px-4 text-center text-xs">
                {counts.all === 0 && !query.q && query.outputMode === 'all' ? (
                  <span className="text-slate-400">当前企业空间尚未产生用印审计记录</span>
                ) : (
                  <div className="space-y-2">
                    <div className="text-slate-500">未找到匹配的审计记录</div>
                    <button
                      type="button"
                      onClick={handleResetFilters}
                      className="text-blue-600 hover:underline font-medium"
                    >
                      重置搜索与筛选条件
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        <Pagination
          variant="card"
          page={query.page}
          pageSize={query.pageSize}
          total={total}
          loading={loading}
          onPageChange={handlePageChange}
          onPageSizeChange={handlePageSizeChange}
        />
      </div>

      {/* 桌面端审计表格（完整保留） */}
      <div className="hidden md:block bg-white border border-slate-200/90 rounded-2xl overflow-hidden shadow-sm shadow-slate-900/[0.02]">
        <div className={`overflow-x-auto thin-scrollbar transition-opacity ${loading && initialized ? 'opacity-60 pointer-events-none' : ''}`}>
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200/90 bg-slate-50/90 text-slate-500">
                <th className="py-3 px-3 font-medium whitespace-nowrap">用印时间</th>
                <th className="py-3 px-3 font-medium whitespace-nowrap">操作人 / IP</th>
                <th className="py-3 px-3 font-medium whitespace-nowrap">合同名称</th>
                <th className="py-3 px-3 font-medium whitespace-nowrap">用印摘要</th>
                <th className="py-3 px-3 font-medium whitespace-nowrap">安全模式</th>
                <th className="py-3 px-3 font-medium whitespace-nowrap">SHA-256 指纹</th>
                <th className="py-3 px-3 font-medium text-right whitespace-nowrap">存证与下载</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {!initialized && loading ? (
                <tr>
                  <td colSpan={7} className="py-14 text-center">
                    <div className="inline-flex items-center gap-2 text-slate-500 text-xs">
                      <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
                      <span>正在加载审计日志...</span>
                    </div>
                  </td>
                </tr>
              ) : (
                items.map(log => {
                const isFlattened = log.output_mode === 'flattened_image';
                const copied = copiedId === log.id;
                return (
                  <tr key={log.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-3 px-3 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                      {new Date(log.created_at).toLocaleString('zh-CN')}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <div className="font-medium text-slate-900">{log.operator_name}</div>
                      <div className="text-[11px] text-slate-400 font-mono">{log.client_ip}</div>
                    </td>
                    <td className="py-3 px-3 max-w-[200px]">
                      <div className="font-medium text-slate-900 truncate" title={log.contract_title}>
                        {log.contract_title}
                      </div>
                    </td>
                    <td className="py-3 px-3 max-w-[180px] text-slate-600">
                      <div className="truncate" title={log.summary}>
                        {log.summary}
                      </div>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-medium whitespace-nowrap ${
                          isFlattened
                            ? 'bg-blue-50/80 text-blue-700 border-blue-200/80'
                            : 'bg-slate-100 text-slate-700 border-slate-200/80'
                        }`}
                      >
                        {isFlattened ? '防篡改合成' : '保留文字层'}
                      </span>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleCopySha(log.id, log.output_sha256)}
                        title={`点击复制完整 SHA-256：${log.output_sha256}`}
                        className="group inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-slate-50 hover:bg-blue-50 border border-slate-200/80 hover:border-blue-300 font-mono text-[11px] text-slate-600 hover:text-blue-700 transition"
                      >
                        <span>
                          {log.output_sha256.slice(0, 8)}…{log.output_sha256.slice(-6)}
                        </span>
                        {copied ? (
                          <Check className="w-3 h-3 text-emerald-600 shrink-0" />
                        ) : (
                          <Copy className="w-3 h-3 text-slate-400 group-hover:text-blue-600 shrink-0" />
                        )}
                      </button>
                    </td>
                    <td className="py-3 px-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setDetailLog(log)}
                          className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-slate-200 bg-white hover:border-blue-400 hover:text-blue-700 font-medium text-slate-600 transition"
                        >
                          <Eye className="w-3 h-3" />
                          明细
                        </button>
                        <a
                          href={resolveApiUrl(log.download_url)}
                          className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-slate-200 bg-white hover:border-blue-400 hover:text-blue-700 font-medium text-slate-700 transition"
                        >
                          <Download className="w-3 h-3" />
                          下载
                        </a>
                      </div>
                    </td>
                  </tr>
                );
                })
              )}

              {initialized && items.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-14 text-center">
                    {counts.all === 0 && !query.q && query.outputMode === 'all' ? (
                      <span className="text-slate-400">当前企业空间尚未产生用印审计记录</span>
                    ) : (
                      <div className="space-y-2">
                        <div className="text-slate-500">未找到匹配的审计记录</div>
                        <button
                          type="button"
                          onClick={handleResetFilters}
                          className="text-blue-600 hover:underline font-medium"
                        >
                          重置搜索与筛选条件
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <Pagination
          variant="embedded"
          page={query.page}
          pageSize={query.pageSize}
          total={total}
          loading={loading}
          onPageChange={handlePageChange}
          onPageSizeChange={handlePageSizeChange}
        />
      </div>

      {/* 用印明细存证弹窗：max-h-[90dvh] 吸底弹性结构 */}
      <ModalPortal open={Boolean(detailLog)} onClose={() => setDetailLog(null)}>
        {detailLog && (
          <div className="animate-modal bg-white rounded-2xl max-w-lg w-full max-h-[90dvh] flex flex-col shadow-2xl border border-slate-200/90 overflow-hidden my-auto text-xs">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="font-semibold text-sm text-slate-900 truncate">用印存证快照明细</h3>
                  <p className="text-[11px] text-slate-400 font-mono truncate">{detailLog.id}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDetailLog(null)}
                aria-label="关闭"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto thin-scrollbar p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 p-3.5 rounded-xl bg-slate-50 border border-slate-200/80">
                <div className="sm:col-span-2">
                  <div className="text-[11px] text-slate-400">合同名称</div>
                  <div className="font-semibold text-slate-900 mt-0.5">{detailLog.contract_title}</div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-400">签发时间</div>
                  <div className="font-mono text-slate-700 mt-0.5">
                    {new Date(detailLog.created_at).toLocaleString('zh-CN')}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-400">操作人 / IP</div>
                  <div className="text-slate-700 mt-0.5">
                    {detailLog.operator_name} <span className="font-mono text-slate-400">({detailLog.client_ip})</span>
                  </div>
                </div>
                <div className="sm:col-span-2">
                  <div className="text-[11px] text-slate-400">用印摘要</div>
                  <div className="text-slate-800 mt-0.5">{detailLog.summary}</div>
                </div>
              </div>

              {/* 落章坐标与骑缝明细 */}
              <div className="space-y-2">
                <div className="font-semibold text-slate-800">落章坐标与骑缝参数快照</div>
                {detailStamps.length > 0 ? (
                  <div className="rounded-xl border border-slate-200/90 divide-y divide-slate-100 overflow-hidden">
                    {detailStamps.map((st, idx) => (
                      <div key={idx} className="px-3 py-2 flex flex-wrap items-center justify-between gap-1 bg-white">
                        <span className="font-medium text-slate-700">
                          正章 #{idx + 1} · 第 {st.page ?? '-'} 页
                        </span>
                        <span className="font-mono text-[11px] text-slate-500">
                          中心 ({((st.cx_ratio ?? 0) * 100).toFixed(1)}%, {((st.cy_ratio ?? 0) * 100).toFixed(1)}%) ·{' '}
                          {st.angle_deg ?? 0}°
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-slate-400 px-3 py-2 rounded-lg bg-slate-50">本次签发未包含正章</div>
                )}

                {detailSeam && (
                  <div className="px-3 py-2 rounded-xl border border-slate-200/90 bg-slate-50/60 flex flex-wrap items-center justify-between gap-1">
                    <span className="text-slate-600 font-medium">多页骑缝章</span>
                    {detailSeam.enabled ? (
                      <span className="font-mono text-[11px] text-emerald-700">
                        已启用 · {detailSeam.side === 'left' ? '左侧' : '右侧'} · Y=
                        {Math.round((detailSeam.y_ratio ?? 0.5) * 100)}%
                        {detailSeam.skip_first_page ? ' · 跳过首页' : ''}
                      </span>
                    ) : (
                      <span className="text-slate-400">未启用</span>
                    )}
                  </div>
                )}
              </div>

              {/* 完整 SHA-256 */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-800">成品 SHA-256 存证指纹</span>
                  <button
                    type="button"
                    onClick={() => handleCopySha(detailLog.id, detailLog.output_sha256)}
                    className="inline-flex items-center gap-1 text-blue-600 hover:text-blue-700 font-medium"
                  >
                    {copiedId === detailLog.id ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    {copiedId === detailLog.id ? '已复制' : '复制完整指纹'}
                  </button>
                </div>
                <div className="font-mono text-[11px] break-all text-slate-700 bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2">
                  {detailLog.output_sha256}
                </div>
              </div>
            </div>

            <div className="px-5 py-3.5 bg-slate-50/80 border-t border-slate-100 flex items-center justify-end gap-2 shrink-0 pb-safe">
              <button
                type="button"
                onClick={() => setDetailLog(null)}
                className="px-3.5 py-2 sm:py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 font-medium hover:bg-slate-50 transition"
              >
                关闭
              </button>
              <a
                href={resolveApiUrl(detailLog.download_url)}
                className="inline-flex items-center gap-1.5 px-4 py-2 sm:py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold shadow-sm transition"
              >
                <Download className="w-3.5 h-3.5" />
                下载归档成品 PDF
              </a>
            </div>
          </div>
        )}
      </ModalPortal>
    </div>
  );
};
