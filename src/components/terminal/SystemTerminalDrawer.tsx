import React, { useEffect, useRef, useState } from 'react';
import { Terminal as TerminalIcon, X, Maximize2, Minimize2, Trash2 } from 'lucide-react';
import { Terminal } from '@xterm/xterm';
import { XTermTerminal } from './XTermTerminal';

interface SystemTerminalDrawerProps {
  isOpen: boolean;
  onClose: () => void;
}

export const SystemTerminalDrawer: React.FC<SystemTerminalDrawerProps> = ({
  isOpen,
  onClose,
}) => {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const [isMaximized, setIsMaximized] = useState(false);
  const termInstanceRef = useRef<Terminal | null>(null);

  useEffect(() => {
    if (!isOpen) return;

    let cleanupData: (() => void) | null = null;
    let currentSession: string | null = null;

    async function initSession() {
      try {
        const session = await window.dockerApi.startSystemTerminal();
        currentSession = session.sessionId;
        sessionIdRef.current = session.sessionId;
        setSessionId(session.sessionId);

        cleanupData = window.dockerApi.onSystemTerminalData(session.sessionId, (data) => {
          if (termInstanceRef.current) {
            termInstanceRef.current.write(data);
          }
        });

        setTimeout(() => {
          termInstanceRef.current?.focus();
        }, 50);
      } catch (err) {
        console.error('Failed to start system terminal:', err);
      }
    }

    initSession();

    return () => {
      if (cleanupData) cleanupData();
      if (currentSession) {
        window.dockerApi.sendSystemTerminalInput(currentSession, 'exit\r');
      }
      sessionIdRef.current = null;
      setSessionId(null);
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const handleInput = (data: string) => {
    const sid = sessionIdRef.current || sessionId;
    if (sid) {
      window.dockerApi.sendSystemTerminalInput(sid, data);
    }
  };

  const handleResize = (cols: number, rows: number) => {
    const sid = sessionIdRef.current || sessionId;
    if (sid) {
      window.dockerApi.resizeSystemTerminal(sid, cols, rows);
    }
  };

  const handleClear = () => {
    if (termInstanceRef.current) {
      termInstanceRef.current.clear();
    }
  };

  return (
    <div
      className={`fixed left-0 right-0 bottom-7 bg-docker-bg border-t border-docker-border shadow-2xl flex flex-col z-30 transition-all duration-200 ${
        isMaximized ? 'top-12' : 'h-72'
      }`}
    >
      {/* Header bar */}
      <div className="h-8 bg-docker-surface border-b border-docker-border px-3 flex items-center justify-between select-none">
        <div className="flex items-center space-x-2">
          <TerminalIcon className="w-4 h-4 text-docker-blue" />
          <span className="text-xs font-semibold text-docker-text">Host System Terminal (/bin/bash)</span>
        </div>
        <div className="flex items-center space-x-2">
          <button
            onClick={handleClear}
            className="p-1 rounded text-docker-muted hover:text-docker-text hover:bg-docker-hover"
            title="Clear terminal"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => setIsMaximized(!isMaximized)}
            className="p-1 rounded text-docker-muted hover:text-docker-text hover:bg-docker-hover"
            title={isMaximized ? 'Restore' : 'Maximize'}
          >
            {isMaximized ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
          <button
            onClick={onClose}
            className="p-1 rounded text-docker-muted hover:text-red-400 hover:bg-docker-hover"
            title="Close terminal"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Terminal View */}
      <div className="flex-1 bg-[#13171d] overflow-hidden">
        <XTermTerminal
          onInit={(term) => {
            termInstanceRef.current = term;
          }}
          onData={handleInput}
          onResize={handleResize}
        />
      </div>
    </div>
  );
};
