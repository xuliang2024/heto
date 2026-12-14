import type { ContractStatusCounts } from '../../types/api';

export type StatusFilter = keyof ContractStatusCounts;

const filters = [
  { key: 'all', label: '全部合同', light: '#85b8ff', dark: '#2263ff' },
  { key: 'ready', label: '待盖章', light: '#ffd583', dark: '#ff951a' },
  { key: 'stamped', label: '已签发', light: '#66e4c3', dark: '#00b58a' },
] as const;

function StatusArt({ item }: { item: typeof filters[number] }) {
  const { key, light, dark } = item;
  const fill = `url(#${key}-fill)`;
  return (
    <svg viewBox="0 0 112 84" className="pointer-events-none hidden w-24 shrink-0 sm:block lg:w-[108px]" aria-hidden>
      <defs>
        <linearGradient id={`${key}-fill`} x1="0" y1="0" x2=".65" y2="1">
          <stop stopColor={light} />
          <stop offset="1" stopColor={dark} />
        </linearGradient>
        <linearGradient id={`${key}-paper`} x1=".15" y1="0" x2=".95" y2="1">
          <stop stopColor="white" />
          <stop offset="1" stopColor={light} stopOpacity=".7" />
        </linearGradient>
        <radialGradient id={`${key}-shadow`}>
          <stop stopColor={dark} stopOpacity=".22" />
          <stop offset="1" stopColor={light} stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse cx="57" cy="73" rx="51" ry="8" fill={`url(#${key}-shadow)`} />
      <g fill={light}>
        <path opacity=".8" d="M91 7q0 6 6 6-6 0-6 6 0-6-6-6 6 0 6-6Z" />
        <circle cx="16" cy="49" r="2.3" opacity=".45" />
        <circle cx="98" cy="38" r="1.8" />
      </g>
      {key === 'all' ? (
        <g transform="rotate(-6 55 43)">
          <path fill={fill} d="M22 29a6 6 0 0 1 6-6h14q3 0 5 3l3 4h32a6 6 0 0 1 6 6v27a6 6 0 0 1-6 6H29a7 7 0 0 1-7-7Z" />
          <rect x="36" y="17" width="43" height="42" rx="5" fill={light} transform="rotate(-9 36 17)" />
          <rect x="35" y="14" width="43" height="43" rx="4" fill="white" stroke="#d6e6ff" />
          <path d="M43 23h18m-18 7h27" stroke={light} strokeWidth="3" strokeLinecap="round" />
          <path d="M24 39h29q4 0 6-2l4-3q2-2 6-2h19q6 0 5 6l-5 25a7 7 0 0 1-7 6H28q-6 0-6-6l-3-18q-1-6 5-6Z" fill={fill} stroke="white" strokeOpacity=".65" />
          <path d="M32 49h14" stroke="white" strokeOpacity=".87" strokeWidth="3" strokeLinecap="round" />
        </g>
      ) : (
        <>
          <g transform="rotate(-9 50 40)">
            <rect x="29" y="13" width="45" height="56" rx="5" fill={light} opacity=".65" transform="rotate(-7 52 41)" />
            <path d="M36 10h26l13 13v39a5 5 0 0 1-5 5H36a5 5 0 0 1-5-5V15a5 5 0 0 1 5-5Z" fill={`url(#${key}-paper)`} stroke={light} />
            <path d="M62 10v9q0 4 4 4h9" fill={light} />
            <path d="M40 26h13m-13 8h24m-24 8h19" fill="none" stroke={light} strokeWidth="3" strokeLinecap="round" />
          </g>
          {key === 'ready' ? (
            <g>
              <circle cx="73" cy="53" r="20" fill={fill} stroke="white" strokeWidth="1.5" />
              <circle cx="73" cy="53" r="15" fill="none" stroke="white" strokeOpacity=".5" />
              <path d="M73 42v11l7 4" fill="none" stroke="white" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
            </g>
          ) : (
            <g transform="rotate(7 74 54)">
              <path d="M73 32q9 6 19 7v11q0 15-19 24-19-9-19-24V39q10-1 19-7Z" fill={fill} stroke="white" strokeWidth="1.5" />
              <path d="m64 52 6 6 12-13" fill="none" stroke="white" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
            </g>
          )}
        </>
      )}
    </svg>
  );
}

interface Props {
  counts: ContractStatusCounts | null;
  value: StatusFilter;
  onChange: (status: StatusFilter) => void;
}

export function StatusFilters({ counts, value, onChange }: Props) {
  return (
    <div role="group" aria-label="按合同状态筛选" className="grid grid-cols-3 gap-2 sm:gap-4 xl:gap-5">
      {filters.map(item => {
        const active = item.key === value;
        return (
          <button
            key={item.key}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(item.key)}
            className={`flex min-h-[78px] items-center justify-between rounded-xl border px-2.5 text-left transition sm:min-h-[108px] sm:pl-5 sm:pr-2 lg:pl-6 lg:pr-5 ${active
              ? 'border-[#4984ff] bg-gradient-to-r from-[#edf4ff] to-[#f7faff] shadow-[0_2px_6px_rgba(45,105,255,.07)]'
              : 'border-[#e3e8f0] bg-white shadow-[0_2px_4px_rgba(24,47,91,.025)] hover:border-blue-300'}`}
          >
            <span className="min-w-0">
              <span className={`block text-xs font-medium sm:text-sm ${active ? 'text-blue-600' : 'text-slate-600'}`}>{item.label}</span>
              <span className="mt-1 flex items-baseline gap-1.5 sm:mt-1.5">
                <strong className={`truncate text-[23px] font-semibold leading-tight tabular-nums sm:text-[30px] ${active ? 'text-[#1e60ee]' : 'text-[#162239]'}`}>
                  {counts ? counts[item.key].toLocaleString() : '–'}
                </strong>
                <span className="text-xs text-slate-500 sm:text-[13px]">份</span>
              </span>
            </span>
            <StatusArt item={item} />
          </button>
        );
      })}
    </div>
  );
}
