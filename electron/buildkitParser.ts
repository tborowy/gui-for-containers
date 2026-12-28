import { BuildStep, BuildStepStatus } from '../src/types/docker';

const MAX_LINES_PER_STEP = 1000;
const MAX_TOTAL_LOGS = 3000;

const ANSI_REGEX = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;

interface InternalVertex {
  id: string;
  discoveryOrder: number;
  name: string;
  stage?: string;
  startedAt?: number;
  completedAt?: number;
  cached: boolean;
  error?: string;
  statusText?: string;
  logs: string[];
  partialLine: string;
  loggedStart: boolean;
  loggedError: boolean;
}

interface RawVertex {
  digest?: string;
  name?: string;
  started?: string;
  completed?: string;
  cached?: boolean;
  error?: string;
}

interface RawStatus {
  id?: string;
  vertex?: string;
  name?: string;
  current?: number;
  total?: number;
  started?: string;
  completed?: string;
}

interface RawLog {
  vertex?: string;
  stream?: number;
  data?: string;
  timestamp?: string;
}

interface RawProgressEvent {
  vertexes?: RawVertex[];
  statuses?: RawStatus[];
  logs?: RawLog[];
}

export interface BuildKitSnapshot {
  steps: BuildStep[];
  logs: string[];
  stepCurrent: number;
  stepTotal: number;
  cachedSteps: number;
  currentStep?: string;
  error?: string;
}

function stripAnsi(str: string): string {
  return str.replace(ANSI_REGEX, '');
}

function parseIsoMs(iso?: string): number | undefined {
  if (!iso || iso.startsWith('0001-01-01')) return undefined;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) && ms > 0 ? ms : undefined;
}

function parseStageName(name: string): string | undefined {
  const match = name.match(/^\[([^\s\]]+)(?:\s+\d+\/\d+)?\]/);
  if (!match) return undefined;
  const token = match[1];
  if (/^\d+\/\d+$/.test(token)) return undefined;
  return token;
}

function formatStatusBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

function pushCapped(list: string[], line: string, max: number) {
  list.push(line);
  if (list.length > max) {
    list.splice(0, list.length - max);
  }
}

function normalizeCarriageReturn(segment: string): string {
  if (!segment.includes('\r')) return segment;
  const parts = segment.split('\r');
  for (let i = parts.length - 1; i >= 0; i--) {
    if (parts[i].length > 0) return parts[i];
  }
  return '';
}

export class BuildKitRawJsonParser {
  private vertices = new Map<string, InternalVertex>();
  private nextOrder = 0;
  private combinedLogs: string[] = [];
  private lineBuffer = '';
  private lastError?: string;

  private ensureVertex(id: string): InternalVertex {
    let v = this.vertices.get(id);
    if (!v) {
      v = {
        id,
        discoveryOrder: this.nextOrder++,
        name: id.slice(0, 12),
        cached: false,
        logs: [],
        partialLine: '',
        loggedStart: false,
        loggedError: false,
      };
      this.vertices.set(id, v);
    }
    return v;
  }

  private pushStepLog(vertex: InternalVertex, line: string) {
    const clean = normalizeCarriageReturn(line);
    pushCapped(vertex.logs, clean, MAX_LINES_PER_STEP);
    pushCapped(this.combinedLogs, clean, MAX_TOTAL_LOGS);
  }

  private processLine(rawLine: string): boolean {
    const trimmed = rawLine.trim();
    if (!trimmed) return false;

    if (trimmed.startsWith('{')) {
      let obj: RawProgressEvent;
      try {
        obj = JSON.parse(trimmed);
      } catch {
        const clean = stripAnsi(trimmed);
        if (clean) {
          pushCapped(this.combinedLogs, clean, MAX_TOTAL_LOGS);
          return true;
        }
        return false;
      }

      let changed = false;

      if (Array.isArray(obj.vertexes)) {
        for (const rv of obj.vertexes) {
          if (!rv?.digest) continue;
          const v = this.ensureVertex(rv.digest);

          if (rv.name) {
            v.name = rv.name;
            v.stage = parseStageName(rv.name);
          }

          const startedAt = parseIsoMs(rv.started);
          if (startedAt !== undefined && v.startedAt === undefined) {
            v.startedAt = startedAt;
          }

          const completedAt = parseIsoMs(rv.completed);
          if (completedAt !== undefined) {
            v.completedAt = completedAt;
          }

          if (rv.cached) {
            v.cached = true;
          }

          if (rv.error) {
            const cleanErr = stripAnsi(rv.error).trim();
            if (cleanErr) {
              v.error = cleanErr;
              this.lastError = cleanErr;
            }
          }

          if (v.startedAt !== undefined && !v.loggedStart) {
            v.loggedStart = true;
            pushCapped(this.combinedLogs, `==> ${v.name}`, MAX_TOTAL_LOGS);
          }

          if (v.error && !v.loggedError) {
            v.loggedError = true;
            pushCapped(this.combinedLogs, `ERROR: ${v.error}`, MAX_TOTAL_LOGS);
          }

          changed = true;
        }
      }

      if (Array.isArray(obj.statuses)) {
        for (const rs of obj.statuses) {
          if (!rs?.vertex) continue;
          const v = this.ensureVertex(rs.vertex);
          const label = (rs.id || rs.name || '').trim();
          const hasCurrent = typeof rs.current === 'number' && rs.current >= 0;
          const hasTotal = typeof rs.total === 'number' && rs.total > 0;
          const isDone = parseIsoMs(rs.completed) !== undefined;

          let text = label;
          if (hasCurrent && hasTotal) {
            text = `${label} ${formatStatusBytes(rs.current!)} / ${formatStatusBytes(rs.total!)}`.trim();
          } else if (hasCurrent) {
            text = `${label} ${formatStatusBytes(rs.current!)}`.trim();
          }
          if (isDone) {
            text = `${text} done`.trim();
          }
          if (text) {
            v.statusText = text;
            changed = true;
          }
        }
      }

      if (Array.isArray(obj.logs)) {
        for (const rl of obj.logs) {
          if (!rl?.vertex || typeof rl.data !== 'string' || !rl.data) continue;
          const v = this.ensureVertex(rl.vertex);
          let decoded = '';
          try {
            decoded = Buffer.from(rl.data, 'base64').toString('utf-8');
          } catch {
            continue;
          }
          const clean = stripAnsi(decoded).replace(/\r\n/g, '\n');
          const combined = v.partialLine + clean;
          const parts = combined.split('\n');
          v.partialLine = parts.pop() || '';
          for (const line of parts) {
            this.pushStepLog(v, line);
          }
          changed = true;
        }
      }

      return changed;
    }

    // Non-JSON line (e.g. buildx CLI stderr message)
    if (/context canceled/i.test(trimmed)) {
      return false;
    }
    const clean = stripAnsi(trimmed);
    if (clean) {
      pushCapped(this.combinedLogs, clean, MAX_TOTAL_LOGS);
      return true;
    }
    return false;
  }

  feed(chunk: Buffer | string): boolean {
    const text = typeof chunk === 'string' ? chunk : chunk.toString('utf-8');
    if (!text) return false;
    this.lineBuffer += text;
    const lines = this.lineBuffer.split(/\r?\n/);
    this.lineBuffer = lines.pop() || '';

    let changed = false;
    for (const line of lines) {
      if (this.processLine(line)) {
        changed = true;
      }
    }
    return changed;
  }

  flush(): void {
    if (this.lineBuffer.trim()) {
      this.processLine(this.lineBuffer);
    }
    this.lineBuffer = '';

    for (const v of this.vertices.values()) {
      if (v.partialLine.length > 0) {
        const leftover = v.partialLine;
        v.partialLine = '';
        this.pushStepLog(v, leftover);
      }
    }
  }

  getSnapshot(): BuildKitSnapshot {
    const now = Date.now();
    const sorted = Array.from(this.vertices.values()).sort((a, b) => {
      const aStarted = a.startedAt !== undefined;
      const bStarted = b.startedAt !== undefined;
      if (aStarted && bStarted) {
        if (a.startedAt !== b.startedAt) return a.startedAt! - b.startedAt!;
        return a.discoveryOrder - b.discoveryOrder;
      }
      if (aStarted !== bStarted) return aStarted ? -1 : 1;
      return a.discoveryOrder - b.discoveryOrder;
    });

    let stepCurrent = 0;
    let cachedSteps = 0;
    const runningNames: string[] = [];
    let errorStepName: string | undefined;
    let lastCompletedName: string | undefined;

    const steps: BuildStep[] = sorted.map((v, i) => {
      let status: BuildStepStatus;
      if (v.error) {
        status = 'error';
        stepCurrent += 1;
        errorStepName = v.name;
      } else if (v.cached) {
        status = 'cached';
        stepCurrent += 1;
        cachedSteps += 1;
        lastCompletedName = v.name;
      } else if (v.completedAt !== undefined) {
        status = 'completed';
        stepCurrent += 1;
        lastCompletedName = v.name;
      } else if (v.startedAt !== undefined) {
        status = 'running';
        runningNames.push(v.name);
      } else {
        status = 'pending';
      }

      let durationMs: number | undefined;
      if (v.startedAt !== undefined) {
        if (v.completedAt !== undefined) {
          durationMs = Math.max(0, v.completedAt - v.startedAt);
        } else if (status === 'running') {
          durationMs = Math.max(0, now - v.startedAt);
        }
      }

      const logs = v.partialLine.length > 0
        ? [...v.logs, normalizeCarriageReturn(v.partialLine)]
        : [...v.logs];

      return {
        id: v.id,
        index: i + 1,
        name: v.name,
        stage: v.stage,
        status,
        startedAt: v.startedAt,
        completedAt: v.completedAt,
        durationMs,
        cached: v.cached || undefined,
        error: v.error,
        statusText: v.statusText,
        logs,
      };
    });

    let currentStep: string | undefined;
    if (runningNames.length > 1) {
      currentStep = `${runningNames[0]} (+${runningNames.length - 1} parallel)`;
    } else if (runningNames.length === 1) {
      currentStep = runningNames[0];
    } else if (errorStepName) {
      currentStep = errorStepName;
    } else if (lastCompletedName) {
      currentStep = lastCompletedName;
    }

    return {
      steps,
      logs: [...this.combinedLogs],
      stepCurrent,
      stepTotal: steps.length,
      cachedSteps,
      currentStep,
      error: this.lastError,
    };
  }
}
