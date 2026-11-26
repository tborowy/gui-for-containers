import React, { useState, useEffect } from 'react';
import {
  Settings,
  X,
  Check,
  AlertCircle,
  RefreshCw,
  Server,
  Globe,
  Shield,
  FolderOpen,
  Info,
} from 'lucide-react';
import { EngineInfo, DockerConnectionConfig } from '../../types/docker';
import { formatBytes } from '../../utils/format';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  engineInfo: EngineInfo | null;
  onUpdateConnection?: (config: DockerConnectionConfig | string) => Promise<EngineInfo>;
  onUpdateSocketPath?: (path: string) => Promise<EngineInfo>;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  engineInfo,
  onUpdateConnection,
  onUpdateSocketPath,
}) => {
  const currentCfg = engineInfo?.connectionConfig;
  const initialMode = currentCfg?.type === 'tcp' ? 'remote' : 'socket';

  const [activeTab, setActiveTab] = useState<'socket' | 'remote'>(initialMode);
  const [socketInput, setSocketInput] = useState(
    currentCfg?.socketPath || engineInfo?.socketPath || '/var/run/docker.sock'
  );

  // Remote configuration fields
  const [remoteHost, setRemoteHost] = useState(currentCfg?.host || 'localhost');
  const [remotePort, setRemotePort] = useState<number>(currentCfg?.port || 2375);
  const [remoteProtocol, setRemoteProtocol] = useState<'http' | 'https'>(
    currentCfg?.protocol || 'http'
  );
  const [tlsVerify, setTlsVerify] = useState<boolean>(currentCfg?.tlsVerify ?? true);
  const [caPath, setCaPath] = useState(currentCfg?.caPath || '');
  const [certPath, setCertPath] = useState(currentCfg?.certPath || '');
  const [keyPath, setKeyPath] = useState(currentCfg?.keyPath || '');

  const [isTesting, setIsTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ success: boolean; msg: string } | null>(null);

  // Sync state when engineInfo changes
  useEffect(() => {
    if (engineInfo?.connectionConfig) {
      const cfg = engineInfo.connectionConfig;
      if (cfg.type === 'tcp') {
        setActiveTab('remote');
        setRemoteHost(cfg.host || 'localhost');
        setRemotePort(cfg.port || (cfg.protocol === 'https' ? 2376 : 2375));
        setRemoteProtocol(cfg.protocol || 'http');
        setTlsVerify(cfg.tlsVerify ?? true);
        setCaPath(cfg.caPath || '');
        setCertPath(cfg.certPath || '');
        setKeyPath(cfg.keyPath || '');
      } else {
        setActiveTab('socket');
        setSocketInput(cfg.socketPath || '/var/run/docker.sock');
      }
    } else if (engineInfo?.socketPath) {
      if (engineInfo.socketPath.startsWith('http://') || engineInfo.socketPath.startsWith('https://') || engineInfo.socketPath.startsWith('tcp://')) {
        setActiveTab('remote');
      } else {
        setSocketInput(engineInfo.socketPath);
      }
    }
  }, [engineInfo]);

  if (!isOpen) return null;

  const handleSocketPreset = (path: string) => {
    setSocketInput(path);
  };

  const handleRemotePreset = (presetHost: string, presetPort: number, proto: 'http' | 'https') => {
    setRemoteHost(presetHost);
    setRemotePort(presetPort);
    setRemoteProtocol(proto);
  };

  const handleBrowseCert = async (setter: (p: string) => void) => {
    if (window.dockerApi.selectCertFile) {
      try {
        const filePath = await window.dockerApi.selectCertFile();
        if (filePath) {
          setter(filePath);
        }
      } catch (err) {
        console.error('File browse error:', err);
      }
    }
  };

  const handleApply = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsTesting(true);
    setTestResult(null);

    try {
      let targetConfig: DockerConnectionConfig;
      if (activeTab === 'socket') {
        targetConfig = {
          type: 'socket',
          socketPath: socketInput.trim(),
        };
      } else {
        targetConfig = {
          type: 'tcp',
          host: remoteHost.trim(),
          port: Number(remotePort) || (remoteProtocol === 'https' ? 2376 : 2375),
          protocol: remoteProtocol,
          tlsVerify: remoteProtocol === 'https' ? tlsVerify : false,
          caPath: caPath.trim() || undefined,
          certPath: certPath.trim() || undefined,
          keyPath: keyPath.trim() || undefined,
        };
      }

      let res: EngineInfo;
      if (onUpdateConnection) {
        res = await onUpdateConnection(targetConfig);
      } else if (onUpdateSocketPath) {
        if (targetConfig.type === 'socket') {
          res = await onUpdateSocketPath(targetConfig.socketPath || '/var/run/docker.sock');
        } else {
          res = await onUpdateSocketPath(`${targetConfig.protocol}://${targetConfig.host}:${targetConfig.port}`);
        }
      } else {
        res = await window.dockerApi.setConnection(targetConfig);
      }

      if (res.connected) {
        setTestResult({
          success: true,
          msg: `Successfully connected to daemon (${res.serverVersion || 'OK'}, API ${res.apiVersion || 'v1'})`,
        });
      } else {
        setTestResult({
          success: false,
          msg: res.error || 'Failed to connect to daemon',
        });
      }
    } catch (err: any) {
      setTestResult({ success: false, msg: err.message || 'Error saving connection' });
    } finally {
      setIsTesting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-docker-bg border border-docker-border rounded-xl w-full max-w-2xl max-h-[90vh] shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="h-12 bg-docker-surface border-b border-docker-border px-5 flex items-center justify-between shrink-0">
          <div className="flex items-center space-x-2">
            <Settings className="w-4 h-4 text-docker-blue" />
            <h3 className="text-xs font-bold text-docker-text">GUIForContainers Settings</h3>
          </div>
          <button
            onClick={onClose}
            className="text-docker-muted hover:text-docker-text p-1 rounded hover:bg-docker-hover"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tab Navigation */}
        <div className="flex border-b border-docker-border bg-docker-surface/40 px-5 pt-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              setActiveTab('socket');
              setTestResult(null);
            }}
            className={`flex items-center space-x-2 px-4 py-2 border-b-2 text-xs font-medium transition ${
              activeTab === 'socket'
                ? 'border-docker-blue text-white'
                : 'border-transparent text-docker-muted hover:text-docker-text'
            }`}
          >
            <Server className="w-3.5 h-3.5" />
            <span>Local Unix Socket</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('remote');
              setTestResult(null);
            }}
            className={`flex items-center space-x-2 px-4 py-2 border-b-2 text-xs font-medium transition ${
              activeTab === 'remote'
                ? 'border-docker-blue text-white'
                : 'border-transparent text-docker-muted hover:text-docker-text'
            }`}
          >
            <Globe className="w-3.5 h-3.5" />
            <span>Remote Daemon (HTTP / HTTPS / TCP)</span>
          </button>
        </div>

        {/* Scrollable Form Body */}
        <div className="p-5 space-y-5 text-xs overflow-y-auto flex-1">
          <form onSubmit={handleApply} className="space-y-4">
            {activeTab === 'socket' ? (
              <div className="space-y-3">
                <div>
                  <label className="block text-docker-text font-medium mb-1">
                    Unix Domain Socket Path
                  </label>
                  <div className="text-[11px] text-docker-muted mb-2">
                    Direct communication with the native Linux Docker daemon or rootless Podman daemon via IPC.
                  </div>
                  <input
                    type="text"
                    required
                    value={socketInput}
                    onChange={(e) => setSocketInput(e.target.value)}
                    placeholder="/var/run/docker.sock"
                    className="w-full bg-docker-surface border border-docker-border rounded px-3 py-2 text-docker-text font-mono text-xs focus:outline-none focus:border-docker-blue"
                  />
                </div>

                {/* Presets */}
                <div className="flex items-center space-x-2 pt-1">
                  <span className="text-[11px] text-docker-muted">Presets:</span>
                  <button
                    type="button"
                    onClick={() => handleSocketPreset('/var/run/docker.sock')}
                    className="px-2.5 py-1 rounded bg-docker-card hover:bg-docker-hover text-[11px] font-mono text-docker-blue border border-docker-border transition"
                  >
                    /var/run/docker.sock (Docker)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSocketPreset('/run/user/1000/podman/podman.sock')}
                    className="px-2.5 py-1 rounded bg-docker-card hover:bg-docker-hover text-[11px] font-mono text-purple-400 border border-docker-border transition"
                  >
                    podman.sock (Podman)
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                {/* Protocol Selector */}
                <div>
                  <label className="block text-docker-text font-medium mb-1.5">Connection Protocol</label>
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        setRemoteProtocol('http');
                        if (remotePort === 2376) setRemotePort(2375);
                      }}
                      className={`p-2.5 rounded-lg border text-left flex items-start space-x-2.5 transition ${
                        remoteProtocol === 'http'
                          ? 'border-docker-blue bg-docker-blue/10 text-white'
                          : 'border-docker-border bg-docker-surface text-docker-muted hover:text-docker-text'
                      }`}
                    >
                      <Globe className="w-4 h-4 mt-0.5 shrink-0 text-docker-blue" />
                      <div>
                        <div className="font-semibold text-xs text-docker-text">HTTP (tcp://)</div>
                        <div className="text-[10px] text-docker-muted">Standard unencrypted API (default port 2375)</div>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setRemoteProtocol('https');
                        if (remotePort === 2375) setRemotePort(2376);
                      }}
                      className={`p-2.5 rounded-lg border text-left flex items-start space-x-2.5 transition ${
                        remoteProtocol === 'https'
                          ? 'border-docker-blue bg-docker-blue/10 text-white'
                          : 'border-docker-border bg-docker-surface text-docker-muted hover:text-docker-text'
                      }`}
                    >
                      <Shield className="w-4 h-4 mt-0.5 shrink-0 text-green-400" />
                      <div>
                        <div className="font-semibold text-xs text-docker-text">HTTPS / TLS</div>
                        <div className="text-[10px] text-docker-muted">Encrypted with TLS / mTLS (default port 2376)</div>
                      </div>
                    </button>
                  </div>
                </div>

                {/* Host & Port */}
                <div className="grid grid-cols-3 gap-3">
                  <div className="col-span-2">
                    <label className="block text-docker-text font-medium mb-1">Host / IP Address</label>
                    <input
                      type="text"
                      required
                      value={remoteHost}
                      onChange={(e) => setRemoteHost(e.target.value)}
                      placeholder="e.g. 192.168.1.100 or docker-host.local"
                      className="w-full bg-docker-surface border border-docker-border rounded px-3 py-2 text-docker-text font-mono text-xs focus:outline-none focus:border-docker-blue"
                    />
                  </div>
                  <div>
                    <label className="block text-docker-text font-medium mb-1">Port</label>
                    <input
                      type="number"
                      required
                      value={remotePort}
                      onChange={(e) => setRemotePort(parseInt(e.target.value, 10) || 0)}
                      placeholder={remoteProtocol === 'https' ? '2376' : '2375'}
                      className="w-full bg-docker-surface border border-docker-border rounded px-3 py-2 text-docker-text font-mono text-xs focus:outline-none focus:border-docker-blue"
                    />
                  </div>
                </div>

                {/* Quick Presets */}
                <div className="flex items-center space-x-2">
                  <span className="text-[11px] text-docker-muted">Presets:</span>
                  <button
                    type="button"
                    onClick={() => handleRemotePreset('127.0.0.1', 2375, 'http')}
                    className="px-2 py-0.5 rounded bg-docker-card hover:bg-docker-hover text-[11px] font-mono text-docker-blue border border-docker-border transition"
                  >
                    127.0.0.1:2375 (HTTP)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRemotePreset('192.168.1.100', 2375, 'http')}
                    className="px-2 py-0.5 rounded bg-docker-card hover:bg-docker-hover text-[11px] font-mono text-docker-blue border border-docker-border transition"
                  >
                    LAN :2375
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRemotePreset('127.0.0.1', 2376, 'https')}
                    className="px-2 py-0.5 rounded bg-docker-card hover:bg-docker-hover text-[11px] font-mono text-green-400 border border-docker-border transition"
                  >
                    127.0.0.1:2376 (TLS)
                  </button>
                </div>

                {/* TLS Certificates (if HTTPS) */}
                {remoteProtocol === 'https' && (
                  <div className="bg-docker-card/60 border border-docker-border rounded-lg p-3.5 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center space-x-2">
                        <Shield className="w-3.5 h-3.5 text-green-400" />
                        <span className="font-semibold text-xs text-docker-text">TLS Authentication & Certificates</span>
                      </div>
                      <label className="flex items-center space-x-2 text-[11px] text-docker-muted cursor-pointer">
                        <input
                          type="checkbox"
                          checked={tlsVerify}
                          onChange={(e) => setTlsVerify(e.target.checked)}
                          className="rounded border-docker-border text-docker-blue focus:ring-0"
                        />
                        <span>Verify TLS Certs</span>
                      </label>
                    </div>

                    {/* CA Cert */}
                    <div>
                      <label className="block text-[11px] text-docker-muted mb-1">CA Certificate (ca.pem)</label>
                      <div className="flex space-x-2">
                        <input
                          type="text"
                          value={caPath}
                          onChange={(e) => setCaPath(e.target.value)}
                          placeholder="Path to ca.pem"
                          className="flex-1 bg-docker-surface border border-docker-border rounded px-2.5 py-1.5 text-docker-text font-mono text-[11px] focus:outline-none focus:border-docker-blue"
                        />
                        <button
                          type="button"
                          onClick={() => handleBrowseCert(setCaPath)}
                          className="px-2.5 py-1.5 bg-docker-hover border border-docker-border rounded hover:text-white flex items-center space-x-1 text-[11px]"
                          title="Browse..."
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                          <span>Browse</span>
                        </button>
                      </div>
                    </div>

                    {/* Client Cert */}
                    <div>
                      <label className="block text-[11px] text-docker-muted mb-1">Client Certificate (cert.pem)</label>
                      <div className="flex space-x-2">
                        <input
                          type="text"
                          value={certPath}
                          onChange={(e) => setCertPath(e.target.value)}
                          placeholder="Path to cert.pem"
                          className="flex-1 bg-docker-surface border border-docker-border rounded px-2.5 py-1.5 text-docker-text font-mono text-[11px] focus:outline-none focus:border-docker-blue"
                        />
                        <button
                          type="button"
                          onClick={() => handleBrowseCert(setCertPath)}
                          className="px-2.5 py-1.5 bg-docker-hover border border-docker-border rounded hover:text-white flex items-center space-x-1 text-[11px]"
                          title="Browse..."
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                          <span>Browse</span>
                        </button>
                      </div>
                    </div>

                    {/* Client Key */}
                    <div>
                      <label className="block text-[11px] text-docker-muted mb-1">Client Key (key.pem)</label>
                      <div className="flex space-x-2">
                        <input
                          type="text"
                          value={keyPath}
                          onChange={(e) => setKeyPath(e.target.value)}
                          placeholder="Path to key.pem"
                          className="flex-1 bg-docker-surface border border-docker-border rounded px-2.5 py-1.5 text-docker-text font-mono text-[11px] focus:outline-none focus:border-docker-blue"
                        />
                        <button
                          type="button"
                          onClick={() => handleBrowseCert(setKeyPath)}
                          className="px-2.5 py-1.5 bg-docker-hover border border-docker-border rounded hover:text-white flex items-center space-x-1 text-[11px]"
                          title="Browse..."
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                          <span>Browse</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* Remote explanation note */}
                <div className="bg-docker-surface/60 border border-docker-border rounded-lg p-3 text-[11px] text-docker-muted flex items-start space-x-2">
                  <Info className="w-4 h-4 text-docker-blue shrink-0 mt-0.5" />
                  <div>
                    <span className="font-semibold text-docker-text block mb-0.5">
                      Standard Docker Remote Management:
                    </span>
                    Docker daemon natively supports remote access via{' '}
                    <code className="bg-docker-bg px-1 py-0.5 rounded text-docker-text font-mono">
                      -H tcp://0.0.0.0:2375
                    </code>{' '}
                    (or port 2376 with TLS). This corresponds directly to the official{' '}
                    <code className="bg-docker-bg px-1 py-0.5 rounded text-docker-text font-mono">
                      DOCKER_HOST
                    </code>{' '}
                    protocol used by Docker CLI, Portainer, and CI tools.
                  </div>
                </div>
              </div>
            )}

            {/* Test result alert */}
            {testResult && (
              <div
                className={`p-3 rounded border text-xs flex items-center space-x-2 ${
                  testResult.success
                    ? 'bg-green-500/10 border-green-500/30 text-green-400'
                    : 'bg-red-500/10 border-red-500/30 text-red-400'
                }`}
              >
                {testResult.success ? (
                  <Check className="w-4 h-4 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0" />
                )}
                <span className="font-mono text-[11px]">{testResult.msg}</span>
              </div>
            )}

            <div className="flex justify-end pt-1">
              <button
                type="submit"
                disabled={isTesting}
                className="px-4 py-1.5 rounded bg-docker-blue hover:bg-docker-blue/80 text-black font-semibold text-xs flex items-center space-x-1.5 transition disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isTesting ? 'animate-spin' : ''}`} />
                <span>{isTesting ? 'Connecting...' : 'Save & Reconnect'}</span>
              </button>
            </div>
          </form>

          {/* Engine Status details */}
          <div className="pt-4 border-t border-docker-border">
            <h4 className="text-xs font-semibold text-docker-text uppercase tracking-wider mb-3">
              Connected Engine Details
            </h4>

            {engineInfo?.connected ? (
              <div className="grid grid-cols-2 gap-3 bg-docker-card p-3 rounded-lg border border-docker-border font-mono text-[11px]">
                <div>
                  <span className="text-docker-muted block">Endpoint</span>
                  <span className="text-docker-blue font-bold truncate block" title={engineInfo.socketPath}>
                    {engineInfo.socketPath}
                  </span>
                </div>
                <div>
                  <span className="text-docker-muted block">Engine Version</span>
                  <span className="text-docker-text font-bold">{engineInfo.serverVersion || 'N/A'}</span>
                </div>
                <div>
                  <span className="text-docker-muted block">API Version</span>
                  <span className="text-docker-text">{engineInfo.apiVersion || 'N/A'}</span>
                </div>
                <div>
                  <span className="text-docker-muted block">Operating System</span>
                  <span className="text-docker-text">
                    {engineInfo.os || 'Linux'} ({engineInfo.arch || 'x86_64'})
                  </span>
                </div>
                <div>
                  <span className="text-docker-muted block">CPUs / Memory</span>
                  <span className="text-docker-text">
                    {engineInfo.ncpu || 0} CPUs | {formatBytes(engineInfo.memTotal || 0)}
                  </span>
                </div>
                <div>
                  <span className="text-docker-muted block">Total Containers / Images</span>
                  <span className="text-docker-text">
                    {engineInfo.containersTotal ?? 0} / {engineInfo.imagesCount ?? 0}
                  </span>
                </div>
              </div>
            ) : (
              <div className="bg-red-500/10 border border-red-500/30 p-3 rounded-lg text-red-400 text-xs flex items-start space-x-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold mb-0.5">Daemon Disconnected</div>
                  <div className="text-[11px] text-red-400/90">
                    {engineInfo?.error || 'Make sure the Docker daemon or Podman service is active, reachable over network or local socket, and permissions are granted.'}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="h-12 bg-docker-surface border-t border-docker-border px-5 flex items-center justify-end shrink-0">
          <button
            onClick={onClose}
            className="px-4 py-1.5 rounded bg-docker-card hover:bg-docker-hover text-docker-text text-xs border border-docker-border transition"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
