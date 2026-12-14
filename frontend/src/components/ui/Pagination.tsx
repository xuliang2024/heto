import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export const DEFAULT_PAGE_SIZE = 10;
export const DEFAULT_PAGE_SIZE_OPTIONS = [10, 20, 50] as const;

interface PaginationProps {
  page: number;
  pageSize: number;
  total: number;
  pageSizeOptions?: readonly number[];
  loading?: boolean;
  variant?: 'embedded' | 'card';
  onPageChange: (nextPage: number) => void;
  onPageSizeChange: (nextPageSize: number) => void;
}

type PageToken = number | 'ellipsis-left' | 'ellipsis-right';

function buildPageTokens(current: number, totalPages: number): PageToken[] {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  if (current <= 3) {
    return [1, 2, 3, 4, 'ellipsis-right', totalPages];
  }
  if (current >= totalPages - 2) {
    return [1, 'ellipsis-left', totalPages - 3, totalPages - 2, totalPages - 1, totalPages];
  }
  return [1, 'ellipsis-left', current - 1, current, current + 1, 'ellipsis-right', totalPages];
}

export const Pagination: React.FC<PaginationProps> = ({
  page,
  pageSize,
  total,
  pageSizeOptions = DEFAULT_PAGE_SIZE_OPTIONS,
  loading = false,
  variant = 'embedded',
  onPageChange,
  onPageSizeChange,
}) => {
  if (total <= 0) return null;

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const start = (safePage - 1) * pageSize + 1;
  const end = Math.min(total, safePage * pageSize);
  const tokens = buildPageTokens(safePage, totalPages);

  const containerClass =
    variant === 'card'
      ? 'bg-white border border-slate-200/90 rounded-2xl px-3.5 py-3 shadow-sm shadow-slate-900/[0.02]'
      : 'border-t border-slate-100 bg-slate-50/50 px-4 py-3';

  const navBtnClass =
    'inline-flex items-center justify-center gap-1 h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-slate-600 text-xs font-medium hover:border-blue-400 hover:text-blue-700 disabled:opacity-40 disabled:hover:border-slate-200 disabled:hover:text-slate-600 disabled:cursor-not-allowed transition';

  return (
    <div className={`${containerClass} flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2.5 text-xs`}>
      {/* 统计区间与每页条数 */}
      <div className="flex items-center justify-between sm:justify-start gap-3 text-slate-500">
        <span className="whitespace-nowrap">
          显示第{' '}
          <span className="font-mono font-semibold text-slate-700">
            {start}–{end}
          </span>{' '}
          条，共 <span className="font-mono font-semibold text-slate-700">{total}</span> 条
        </span>

        <label className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <span className="text-slate-400">每页</span>
          <select
            aria-label="每页显示条数"
            value={pageSize}
            disabled={loading}
            onChange={e => onPageSizeChange(Number(e.target.value))}
            className="h-7 px-2 rounded-lg border border-slate-200 bg-white text-xs font-mono text-slate-700 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 disabled:opacity-50 transition cursor-pointer"
          >
            {pageSizeOptions.map(opt => (
              <option key={opt} value={opt}>
                {opt} 条
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* 页码控制区 */}
      <div className="flex items-center justify-between sm:ml-auto sm:justify-end gap-1.5">
        <button
          type="button"
          disabled={loading || safePage <= 1}
          onClick={() => onPageChange(safePage - 1)}
          className={navBtnClass}
        >
          <ChevronLeft className="w-3.5 h-3.5" />
          <span>上一页</span>
        </button>

        {/* 移动端简洁页码指示 */}
        <span className="sm:hidden px-2 font-mono text-xs text-slate-600">
          {safePage} / {totalPages}
        </span>

        {/* 桌面端完整页码按钮 */}
        <div className="hidden sm:flex items-center gap-1">
          {tokens.map(token => {
            if (typeof token !== 'number') {
              return (
                <span key={token} className="w-7 h-8 inline-flex items-center justify-center text-slate-400 select-none">
                  …
                </span>
              );
            }
            const active = token === safePage;
            return (
              <button
                key={token}
                type="button"
                disabled={loading}
                aria-current={active ? 'page' : undefined}
                onClick={() => {
                  if (!active) onPageChange(token);
                }}
                className={`min-w-[2rem] h-8 px-2 rounded-lg border font-mono text-xs font-medium transition ${
                  active
                    ? 'bg-blue-600 border-blue-600 text-white shadow-sm shadow-blue-600/20'
                    : 'bg-white border-slate-200 text-slate-600 hover:border-blue-400 hover:text-blue-700 disabled:opacity-50'
                }`}
              >
                {token}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          disabled={loading || safePage >= totalPages}
          onClick={() => onPageChange(safePage + 1)}
          className={navBtnClass}
        >
          <span>下一页</span>
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
