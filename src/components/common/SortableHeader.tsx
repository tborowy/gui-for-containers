import { ArrowUp, ArrowDown, ArrowUpDown } from 'lucide-react';

export type SortOrder = 'asc' | 'desc';

export function getSortedCellClass(_isActive: boolean, extra = ''): string {
  return extra.trim();
}

interface SortableThProps<K extends string> {
  label: string;
  column: K;
  activeColumn: K;
  sortOrder: SortOrder;
  onSort: (column: K) => void;
  align?: 'left' | 'right' | 'center';
  className?: string;
}

export function SortableTh<K extends string>({
  label,
  column,
  activeColumn,
  sortOrder,
  onSort,
  align = 'left',
  className = '',
}: SortableThProps<K>) {
  const isActive = activeColumn === column;
  const justify =
    align === 'right' ? 'justify-end' : align === 'center' ? 'justify-center' : 'justify-start';
  const offset = align === 'right' ? '-mr-2' : align === 'left' ? '-ml-2' : '';

  return (
    <th
      aria-sort={isActive ? (sortOrder === 'asc' ? 'ascending' : 'descending') : 'none'}
      className={`select-none font-semibold ${className}`}
    >
      <div className={`flex items-center ${justify}`}>
        <SortableHeaderButton
          label={label}
          column={column}
          activeColumn={activeColumn}
          sortOrder={sortOrder}
          onSort={onSort}
          align={align === 'right' ? 'right' : 'left'}
          className={offset}
        />
      </div>
    </th>
  );
}

interface SortableHeaderButtonProps<K extends string> {
  label: string;
  column: K;
  activeColumn: K;
  sortOrder: SortOrder;
  onSort: (column: K) => void;
  align?: 'left' | 'right';
  className?: string;
}

export function SortableHeaderButton<K extends string>({
  label,
  column,
  activeColumn,
  sortOrder,
  onSort,
  align = 'left',
  className = '',
}: SortableHeaderButtonProps<K>) {
  const isActive = activeColumn === column;
  return (
    <button
      type="button"
      onClick={() => onSort(column)}
      className={`flex items-center space-x-1 select-none transition group rounded px-2 py-0.5 border uppercase text-[10px] font-semibold tracking-wider whitespace-nowrap ${
        align === 'right' ? 'justify-end text-right' : 'justify-start text-left'
      } ${
        isActive
          ? 'text-docker-blue bg-docker-blue/15 border-docker-blue/35'
          : 'text-docker-muted hover:text-white border-transparent hover:bg-docker-hover/40'
      } ${className}`}
    >
      <span>{label}</span>
      {isActive ? (
        sortOrder === 'asc' ? (
          <ArrowUp className="w-3 h-3 text-docker-blue shrink-0" />
        ) : (
          <ArrowDown className="w-3 h-3 text-docker-blue shrink-0" />
        )
      ) : (
        <ArrowUpDown className="w-3 h-3 opacity-0 group-hover:opacity-60 transition-opacity shrink-0" />
      )}
    </button>
  );
}
