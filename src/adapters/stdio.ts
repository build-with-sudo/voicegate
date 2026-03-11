import { spawn, ChildProcess } from 'node:child_process';
import type { AgentAdapter, AgentAdapterConfig, SessionContext } from '../core/types.js';
import { logger } from '../utils/logger.js';

const log = logger.child({ module: 'adapter:stdio' });

interface StdioConfig extends AgentAdapterConfig {
  type: 'stdio';
  /** The command to run */
  command: string;
  /** Arguments */
  args?: string[];
  /** Working directory */
  cwd?: string;
  /** Environment variables to merge */
  env?: Record<string, string>;
  /** Timeout per response in ms */
  timeoutMs?: number;
  /**
   * Delimiter that signals end of a response from the agent.
   * Default: waits for a blank line (\n\n)
   */
  responseDelimiter?: string;
}

export class StdioAdapter implements AgentAdapter {
  readonly name = 'stdio';
  private processes = new Map<string, ChildProcess>();
  private config: StdioConfig;

  constructor(config: StdioConfig) {
    this.config = config;
    if (!config.command) {
      throw new Error('StdioAdapter requires a "command" in config');
    }
  }

  private getOrSpawn(sessionId: string): ChildProcess {
    let proc = this.processes.get(sessionId);
    if (proc && !proc.killed) return proc;

    log.info(
      { command: this.config.command, args: this.config.args, sessionId },
      'spawning agent process'
    );

    proc = spawn(this.config.command, this.config.args ?? [], {
      cwd: this.config.cwd,
      env: { ...process.env, ...this.config.env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    proc.stderr?.on('data', (data: Buffer) => {
      log.warn({ sessionId }, `agent stderr: ${data.toString().trim()}`);
    });

    proc.on('exit', (code) => {
      log.info({ sessionId, code }, 'agent process exited');
      this.processes.delete(sessionId);
    });

    this.processes.set(sessionId, proc);
    return proc;
  }

  async send(
    message: string,
    session: SessionContext,
    onToken?: (token: string) => void
  ): Promise<string> {
    const proc = this.getOrSpawn(session.id);
    const delimiter = this.config.responseDelimiter ?? '\n\n';
    const timeout = this.config.timeoutMs ?? 30_000;

    return new Promise<string>((resolve, reject) => {
      let buffer = '';
      let timer: NodeJS.Timeout;

      const onData = (data: Buffer) => {
        const chunk = data.toString();
        buffer += chunk;
        onToken?.(chunk);

        // Check if response is complete
        if (buffer.includes(delimiter)) {
          cleanup();
          const response = buffer.split(delimiter)[0].trim();
          resolve(response);
        }
      };

      const cleanup = () => {
        clearTimeout(timer);
        proc.stdout?.removeListener('data', onData);
      };

      timer = setTimeout(() => {
        cleanup();
        if (buffer.trim()) {
          resolve(buffer.trim());
        } else {
          reject(new Error(`Stdio agent timed out after ${timeout}ms`));
        }
      }, timeout);

      proc.stdout?.on('data', onData);

      // Send the message to the agent via stdin
      proc.stdin?.write(message + '\n');
    });
  }

  async cleanup(sessionId: string): Promise<void> {
    const proc = this.processes.get(sessionId);
    if (proc && !proc.killed) {
      proc.kill('SIGTERM');
      this.processes.delete(sessionId);
    }
  }
}
