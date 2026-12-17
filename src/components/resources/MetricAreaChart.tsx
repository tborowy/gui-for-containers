import React, { useId } from 'react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
} from 'recharts';
import { formatChartTime } from '../../utils/format';

export interface ChartSeries {
  key: string;
  label: string;
  color: string;
}

interface MetricAreaChartProps {
  title: string;
  subtitle?: string;
  headerRight?: React.ReactNode;
  data: Array<Record<string, any>>;
  series: ChartSeries[];
  valueFormatter: (value: number) => string;
  yAxisFormatter?: (value: number) => string;
  yDomain?: [number | 'auto' | 'dataMin', number | 'auto' | 'dataMax'];
  referenceLine?: { value: number; label: string; color?: string };
  showSeconds?: boolean;
  height?: number;
  compact?: boolean;
  emptyText?: string;
}

export const MetricAreaChart: React.FC<MetricAreaChartProps> = ({
  title,
  subtitle,
  headerRight,
  data,
  series,
  valueFormatter,
  yAxisFormatter,
  yDomain,
  referenceLine,
  showSeconds = true,
  height = 190,
  compact = false,
  emptyText = 'Collecting metrics...',
}) => {
  const uid = useId().replace(/:/g, '');
  const formatY = yAxisFormatter || valueFormatter;

  return (
    <div
      className={`bg-docker-card border border-docker-border rounded-lg flex flex-col ${
        compact ? 'p-3' : 'p-4'
      }`}
    >
      <div className={`flex items-start justify-between gap-2 ${compact ? 'mb-2' : 'mb-3'}`}>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h3 className={`font-semibold text-docker-text truncate ${compact ? 'text-[11px]' : 'text-xs'}`}>
              {title}
            </h3>
            {!compact && series.length > 1 && (
              <div className="flex items-center gap-2.5 ml-1">
                {series.map((s) => (
                  <span key={s.key} className="flex items-center gap-1 text-[10px] text-docker-muted">
                    <span className="w-2 h-2 rounded-full" style={{ backgroundColor: s.color }} />
                    {s.label}
                  </span>
                ))}
              </div>
            )}
          </div>
          {subtitle && <p className="text-[10px] text-docker-muted truncate mt-0.5">{subtitle}</p>}
        </div>
        {headerRight && <div className="shrink-0 text-right">{headerRight}</div>}
      </div>

      <div style={{ height }} className="w-full relative">
        {data.length < 2 ? (
          <div className="h-full flex items-center justify-center text-xs text-docker-muted font-mono border border-dashed border-docker-border/60 rounded">
            {emptyText}
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart
              data={data}
              margin={compact ? { top: 4, right: 4, left: -12, bottom: 0 } : { top: 6, right: 8, left: 0, bottom: 0 }}
            >
              <defs>
                {series.map((s) => (
                  <linearGradient key={s.key} id={`grad-${uid}-${s.key}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={s.color} stopOpacity={0.32} />
                    <stop offset="95%" stopColor={s.color} stopOpacity={0.01} />
                  </linearGradient>
                ))}
              </defs>
              <CartesianGrid stroke="#282e38" strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="timestamp"
                hide={compact}
                tickFormatter={(ts) => formatChartTime(Number(ts), showSeconds)}
                stroke="#4b5563"
                tick={{ fill: '#8c9ba5', fontSize: 10 }}
                tickLine={false}
                axisLine={{ stroke: '#2d3540' }}
                minTickGap={36}
              />
              <YAxis
                domain={yDomain || [0, 'auto']}
                tickFormatter={(v) => formatY(Number(v))}
                stroke="#4b5563"
                tick={{ fill: '#8c9ba5', fontSize: 10 }}
                tickLine={false}
                axisLine={false}
                width={compact ? 52 : 60}
              />
              <Tooltip
                cursor={{ stroke: '#475569', strokeWidth: 1, strokeDasharray: '3 3' }}
                content={({ active, payload, label }) => {
                  if (!active || !payload || payload.length === 0) return null;
                  return (
                    <div className="bg-[#13171d]/95 border border-docker-border rounded-md px-2.5 py-2 shadow-xl text-[11px] backdrop-blur-sm">
                      <div className="text-[10px] text-docker-muted font-mono mb-1">
                        {formatChartTime(Number(label), true)}
                      </div>
                      <div className="space-y-0.5">
                        {payload.map((entry: any) => (
                          <div key={entry.dataKey} className="flex items-center justify-between gap-4">
                            <span className="flex items-center gap-1.5 text-docker-text">
                              <span
                                className="w-2 h-2 rounded-full"
                                style={{ backgroundColor: entry.color }}
                              />
                              {entry.name}
                            </span>
                            <span className="font-mono font-semibold text-white">
                              {valueFormatter(Number(entry.value ?? 0))}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                }}
              />
              {referenceLine && referenceLine.value > 0 && (
                <ReferenceLine
                  y={referenceLine.value}
                  stroke={referenceLine.color || '#64748b'}
                  strokeDasharray="4 4"
                  label={{
                    value: referenceLine.label,
                    position: 'insideTopRight',
                    fill: '#8c9ba5',
                    fontSize: 10,
                  }}
                />
              )}
              {series.map((s) => (
                <Area
                  key={s.key}
                  type="monotone"
                  dataKey={s.key}
                  name={s.label}
                  stroke={s.color}
                  strokeWidth={compact ? 1.8 : 2}
                  fill={`url(#grad-${uid}-${s.key})`}
                  isAnimationActive={false}
                  dot={false}
                  activeDot={{ r: 3.5, strokeWidth: 1.5, stroke: '#13171d', fill: s.color }}
                />
              ))}
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  );
};
