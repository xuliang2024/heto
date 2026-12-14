import { useState } from 'react';
import { Columns3, Download, Ellipsis, FileSearch, Files, Loader2, RefreshCw, Search, Trash2, X } from 'lucide-react';
import { resolveApiUrl } from '../../api/client';
import type { ContractItem } from '../../types/api';
import { Popover } from '../ui/Popover';
import { contractFiles, formatDate } from './contractData';
import { ContractDetails, FileIcon, StatusBadge } from './ContractDetails';

const columns = { parties: '签署主体', amount: '合同金额', updated: '更新时间' };
const defaults = { parties: true, amount: true, updated: true };
type ColumnKey = keyof typeof columns;

interface Props {
  items: ContractItem[];
  total: number;
  canOperate: boolean;
  loading: boolean;
  error: string;
  search: string;
  filtered: boolean;
  onSearch: (value: string) => void;
  onRefresh: () => void;
  onReset: () => void;
  onUpload: () => void;
  onDelete: (contract: ContractItem) => void;
  onOpenStudio: (contract: ContractItem) => void;
}

interface ActionProps extends Pick<Props, 'canOperate' | 'onOpenStudio' | 'onDelete'> {
  contract: ContractItem;
  onDetails: () => void;
}

function RowActions({ contract, canOperate, onOpenStudio, onDelete, onDetails }: ActionProps) {
  const { source, pdf, signed } = contractFiles(contract);
  const download = signed ?? pdf;
  return (
    <div className="ledger-actions">
      {download && <a className="ledger-link" href={resolveApiUrl(download.download_url)}>{signed ? '下载成品' : '下载定版'}</a>}
      {pdf && (
        <button type="button" className="ledger-link" onClick={() => onOpenStudio(contract)}>
          {!canOperate ? '预览' : signed ? '重盖' : '去盖章'}
        </button>
      )}
      <Popover
        buttonProps={{ 'aria-label': '更多操作', title: '更多操作', className: 'ledger-icon-button' }}
        panelClassName="right-0 w-44"
        trigger={<Ellipsis size={18} />}
      >
        {close => (
          <>
            <button type="button" onClick={() => { close(); onDetails(); }} className="ledger-option">
              <Files size={15} /> 详情与版本
            </button>
            {source && <a className="ledger-option" href={resolveApiUrl(source.download_url)} onClick={close}><Download size={15} /> 下载原件</a>}
            {pdf && <a className="ledger-option" href={resolveApiUrl(pdf.download_url)} onClick={close}>
              <Download size={15} /> 下载定版 PDF {pdf.page_count > 0 && <span className="text-xs text-slate-400">{pdf.page_count} 页</span>}
            </a>}
            {canOperate && (
              <div className="mt-1 border-t border-slate-100 pt-1">
                <button type="button" className="ledger-option text-red-600" onClick={() => { close(); onDelete(contract); }}>
                  <Trash2 size={15} /> 删除合同
                </button>
              </div>
            )}
          </>
        )}
      </Popover>
    </div>
  );
}

export function ContractList(props: Props) {
  const { items, total, canOperate, loading, error, search, filtered, onSearch, onRefresh, onReset, onUpload, onOpenStudio, onDelete } = props;
  const [visible, setVisible] = useState(defaults);
  const [selected, setSelected] = useState<ContractItem | null>(null);
  return (
    <>
      <div className="flex items-center justify-between gap-3 p-3 sm:px-5 sm:py-4 lg:px-6">
        <div className="hidden items-center gap-2.5 sm:flex">
          <h2 className="text-base font-semibold">合同列表</h2>
          {filtered && !loading && !error && <span aria-live="polite" className="text-xs text-slate-500">共 {total} 条</span>}
        </div>
        <div className="flex min-w-0 flex-1 items-center gap-1 sm:max-w-[420px] sm:gap-2">
          <div className="relative mr-1 flex min-w-0 flex-1 items-center sm:mr-2">
            <Search size={16} className="pointer-events-none absolute left-3 text-slate-400" />
            <input
              aria-label="搜索合同"
              value={search}
              onChange={event => onSearch(event.target.value)}
              onKeyDown={event => { if (event.key === 'Escape') onSearch(''); }}
              placeholder="搜索名称、编号或签署方"
              className="h-9 w-full rounded-lg border border-[#dce2eb] pl-9 pr-2 [&:not(:placeholder-shown)]:pr-8 text-[13px] text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/10"
            />
            {search && (
              <button type="button" aria-label="清空搜索" onClick={() => onSearch('')} className="absolute right-1 rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600">
                <X size={15} />
              </button>
            )}
          </div>
          <button type="button" aria-label="刷新合同列表" title="刷新合同列表" disabled={loading} className="ledger-icon-button" onClick={onRefresh}>
            <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
          </button>
          <span className="h-4 w-px bg-slate-200" />
          <Popover
            buttonProps={{ 'aria-label': '列设置', title: '列设置', className: 'ledger-icon-button' }}
            trigger={<Columns3 size={17} />}
            panelClassName="right-0 w-44"
          >
            {() => (
              <>
                <div className="mb-1 flex items-center justify-between border-b border-slate-100 px-2.5 py-2">
                  <span className="font-medium">显示列</span>
                  <button type="button" className="text-xs text-blue-600" onClick={() => setVisible(defaults)}>重置</button>
                </div>
                {(Object.keys(columns) as ColumnKey[]).map(key => (
                  <label className="ledger-option cursor-pointer" key={key}>
                    <input type="checkbox" className="size-3.5 accent-blue-600" checked={visible[key]}
                      onChange={event => setVisible({ ...visible, [key]: event.target.checked })} />
                    {columns[key]}
                  </label>
                ))}
              </>
            )}
          </Popover>
        </div>
      </div>
      {error ? (
        <div role="alert" className="border-t border-slate-100 px-4 py-16 text-center text-sm">
          <p className="mb-3 break-words text-red-600">{error}</p>
          <button type="button" className="ledger-link" onClick={onRefresh}>重新加载</button>
        </div>
      ) : items.length === 0 ? (
        <div className="flex flex-col items-center gap-3 border-t border-slate-100 px-4 py-20 text-sm text-slate-500" role="status">
          {loading ? <><Loader2 size={22} className="animate-spin text-blue-600" />正在加载合同…</> : (
            <>
              <FileSearch className="text-slate-300" size={36} />
              <p>{filtered ? '未找到符合条件的合同' : '当前工作空间还没有合同'}</p>
              {filtered ? <button type="button" onClick={onReset} className="ledger-link">重置搜索与筛选</button>
                : canOperate && <button type="button" onClick={onUpload} className="ledger-link">上传第一份合同</button>}
            </>
          )}
        </div>
      ) : (
        <table className="ledger-table" aria-label="合同列表" aria-busy={loading} inert={loading}>
          <thead>
            <tr>
              <th scope="col">合同名称 / 编号</th>
              {visible.parties && <th scope="col" className="ledger-parties">{columns.parties}</th>}
              {visible.amount && <th scope="col" className="ledger-amount">{columns.amount}</th>}
              <th scope="col" className="ledger-status">状态</th>
              {visible.updated && <th scope="col" className="ledger-updated">{columns.updated}</th>}
              <th scope="col" className="ledger-operation">操作</th>
            </tr>
          </thead>
          <tbody>
            {items.map(c => (
              <tr key={c.id}>
                <td className="ledger-name">
                  <button type="button" title={c.title} onClick={() => setSelected(c)} className="group flex w-full items-center gap-3 text-left">
                    <FileIcon file={contractFiles(c).source} />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium text-[#1b2941] group-hover:text-blue-600">{c.title}</span>
                      <span className="mt-1 block truncate text-xs tabular-nums tracking-[.02em] text-[#8593a8]">{c.contract_no}</span>
                    </span>
                  </button>
                </td>
                {visible.parties && (
                  <td className="ledger-parties">
                    {c.party_a && <div title={c.party_a}><span>甲</span>{c.party_a}</div>}
                    {c.party_b && <div title={c.party_b}><span>乙</span>{c.party_b}</div>}
                    {!c.party_a && !c.party_b && <span className="text-slate-400">—</span>}
                  </td>
                )}
                {visible.amount && (
                  <td className="ledger-amount">
                    <div title={c.amount} className="truncate font-medium tabular-nums text-slate-800">
                      {c.amount || <span className="text-slate-400">—</span>}
                    </div>
                  </td>
                )}
                <td className="ledger-status"><StatusBadge status={c.status} /></td>
                {visible.updated && (
                  <td className="ledger-updated">
                    <time dateTime={c.updated_at} className="tabular-nums">{formatDate(c.updated_at)}</time>
                  </td>
                )}
                <td className="ledger-operation">
                  <RowActions contract={c} canOperate={canOperate} onOpenStudio={onOpenStudio}
                    onDetails={() => setSelected(c)} onDelete={onDelete} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {selected && <ContractDetails contract={selected} canOperate={canOperate} onOpenStudio={onOpenStudio} onClose={() => setSelected(null)} />}
    </>
  );
}
