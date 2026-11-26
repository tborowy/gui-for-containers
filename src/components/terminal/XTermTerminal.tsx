import React, { useEffect, useRef } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';

interface XTermTerminalProps {
  onData?: (data: string) => void;
  onResize?: (cols: number, rows: number) => void;
  onInit?: (term: Terminal) => void;
  className?: string;
}

export const XTermTerminal: React.FC<XTermTerminalProps> = ({
  onData,
  onResize,
  onInit,
  className = '',
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);

  const onDataRef = useRef(onData);
  onDataRef.current = onData;

  const onResizeRef = useRef(onResize);
  onResizeRef.current = onResize;

  useEffect(() => {
    if (!containerRef.current) return;

    const term = new Terminal({
      cursorBlink: true,
      fontSize: 13,
      fontFamily: "'JetBrains Mono', 'Fira Code', 'DejaVu Sans Mono', Consolas, monospace",
      theme: {
        background: '#13171d',
        foreground: '#e2e8f0',
        cursor: '#0db7ed',
        selectionBackground: '#1d63ed40',
        black: '#1f242c',
        red: '#ef4444',
        green: '#22c55e',
        yellow: '#f59e0b',
        blue: '#0db7ed',
        magenta: '#a855f7',
        cyan: '#06b6d4',
        white: '#f8fafc',
        brightBlack: '#64748b',
        brightRed: '#f87171',
        brightGreen: '#4ade80',
        brightYellow: '#fbbf24',
        brightBlue: '#38bdf8',
        brightMagenta: '#c084fc',
        brightCyan: '#22d3ee',
        brightWhite: '#ffffff',
      },
      convertEol: true,
      allowTransparency: true,
    });

    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(containerRef.current);
    fitAddon.fit();
    term.focus();

    termRef.current = term;
    fitAddonRef.current = fitAddon;

    if (onInit) {
      onInit(term);
    }

    term.onData((data) => {
      onDataRef.current?.(data);
    });

    term.onResize(({ cols, rows }) => {
      onResizeRef.current?.(cols, rows);
    });
    onResizeRef.current?.(term.cols, term.rows);

    // Handle container resize
    const ro = new ResizeObserver(() => {
      try {
        fitAddon.fit();
        if (term) {
          onResizeRef.current?.(term.cols, term.rows);
        }
      } catch {}
    });
    ro.observe(containerRef.current);

    return () => {
      ro.disconnect();
      term.dispose();
    };
  }, []);

  return (
    <div
      ref={containerRef}
      onClick={() => termRef.current?.focus()}
      className={`w-full h-full p-2 cursor-text ${className}`}
    />
  );
};
