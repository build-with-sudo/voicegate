import { nanoid } from 'nanoid';
import { SessionContext, ConversationTurn } from './types.js';
import { logger } from '../utils/logger.js';

const log = logger.child({ module: 'session' });

export class SessionManager {
  private sessions = new Map<string, SessionContext>();
  private maxIdleMs: number;
  private maxTurns: number;
  private cleanupInterval: NodeJS.Timeout | null = null;

  constructor(opts?: { maxIdleMs?: number; maxTurns?: number }) {
    this.maxIdleMs = opts?.maxIdleMs ?? 10 * 60 * 1000; // 10 min
    this.maxTurns = opts?.maxTurns ?? 50;
  }

  start() {
    this.cleanupInterval = setInterval(() => this.gc(), 60_000);
  }

  stop() {
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval);
      this.cleanupInterval = null;
    }
  }

  create(agentName: string, metadata?: Record<string, unknown>): SessionContext {
    const id = nanoid(12);
    const session: SessionContext = {
      id,
      agentName,
      startedAt: new Date(),
      metadata: metadata ?? {},
      turns: [],
      transport: {},
    };
    this.sessions.set(id, session);
    log.info({ sessionId: id, agentName }, 'session created');
    return session;
  }

  get(id: string): SessionContext | undefined {
    return this.sessions.get(id);
  }

  addTurn(sessionId: string, turn: ConversationTurn): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;

    session.turns.push(turn);

    // trim old turns to stay within context budget
    if (session.turns.length > this.maxTurns) {
      session.turns = session.turns.slice(-this.maxTurns);
    }
  }

  end(id: string): void {
    const session = this.sessions.get(id);
    if (session) {
      log.info(
        { sessionId: id, turns: session.turns.length },
        'session ended'
      );
      this.sessions.delete(id);
    }
  }

  /** Garbage collect idle sessions */
  private gc() {
    const now = Date.now();
    for (const [id, session] of this.sessions) {
      const lastActivity =
        session.turns.length > 0
          ? session.turns[session.turns.length - 1].timestamp.getTime()
          : session.startedAt.getTime();

      if (now - lastActivity > this.maxIdleMs) {
        log.info({ sessionId: id }, 'session gc: idle timeout');
        this.sessions.delete(id);
      }
    }
  }

  get activeSessions(): number {
    return this.sessions.size;
  }
}
