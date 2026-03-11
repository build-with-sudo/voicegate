import {
  VoiceGateway,
  VoiceGateConfig,
  AgentAdapter,
  STTProvider,
  TTSProvider,
  SessionContext,
  VoiceGatewayEvent,
} from './types.js';
import { SessionManager } from './session.js';
import { logger } from '../utils/logger.js';

const log = logger.child({ module: 'gateway' });

export class Gateway implements VoiceGateway {
  private adapters = new Map<string, AgentAdapter>();
  private sttProvider!: STTProvider;
  private ttsProvider!: TTSProvider;
  private sessions: SessionManager;
  private config: VoiceGateConfig;

  constructor(config: VoiceGateConfig) {
    this.config = config;
    this.sessions = new SessionManager({
      maxIdleMs: config.session?.maxIdleMs,
      maxTurns: config.session?.maxTurns,
    });
  }

  // ── Setup ──────────────────────────────────────────────

  registerAdapter(name: string, adapter: AgentAdapter): void {
    this.adapters.set(name, adapter);
    log.info({ adapter: name }, 'registered agent adapter');
  }

  setSTT(provider: STTProvider): void {
    this.sttProvider = provider;
    log.info({ provider: provider.name }, 'STT provider set');
  }

  setTTS(provider: TTSProvider): void {
    this.ttsProvider = provider;
    log.info({ provider: provider.name }, 'TTS provider set');
  }

  start(): void {
    this.sessions.start();
  }

  stop(): void {
    this.sessions.stop();
  }

  // ── VoiceGateway interface ─────────────────────────────

  getAdapter(name: string): AgentAdapter | undefined {
    return this.adapters.get(name);
  }

  getSTT(): STTProvider {
    return this.sttProvider;
  }

  getTTS(): TTSProvider {
    return this.ttsProvider;
  }

  getSession(id: string): SessionContext | undefined {
    return this.sessions.get(id);
  }

  createSession(
    agentName: string,
    metadata?: Record<string, unknown>
  ): SessionContext {
    const name = agentName || this.config.defaultAgent;
    if (!this.adapters.has(name)) {
      throw new Error(
        `Unknown agent "${name}". Available: ${[...this.adapters.keys()].join(', ')}`
      );
    }
    return this.sessions.create(name, metadata);
  }

  endSession(id: string): void {
    const session = this.sessions.get(id);
    if (session) {
      const adapter = this.adapters.get(session.agentName);
      adapter?.cleanup?.(id);
    }
    this.sessions.end(id);
  }

  /**
   * The full pipeline for a single conversational turn:
   * user text → agent → TTS → audio chunks
   *
   * For the STT part, transports feed audio into the STT stream
   * directly and call handleTurn once they have final text.
   */
  async *handleTurn(
    sessionId: string,
    userText: string
  ): AsyncIterable<VoiceGatewayEvent> {
    const session = this.sessions.get(sessionId);
    if (!session) {
      yield { type: 'error', error: new Error(`Session ${sessionId} not found`) };
      return;
    }

    const adapter = this.adapters.get(session.agentName);
    if (!adapter) {
      yield { type: 'error', error: new Error(`Agent ${session.agentName} not found`) };
      return;
    }

    // Record the user turn
    this.sessions.addTurn(sessionId, {
      role: 'user',
      content: userText,
      timestamp: new Date(),
    });

    yield { type: 'transcript_final', text: userText };

    // ── Get agent response ──────────────────────────────
    let fullResponse = '';
    const tokens: string[] = [];

    try {
      // Try streaming first
      fullResponse = await adapter.send(
        userText,
        session,
        (token) => {
          tokens.push(token);
        }
      );
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      log.error({ err: error, sessionId }, 'agent error');
      yield { type: 'error', error };
      return;
    }

    yield { type: 'agent_response', text: fullResponse };

    // Record the assistant turn
    this.sessions.addTurn(sessionId, {
      role: 'assistant',
      content: fullResponse,
      timestamp: new Date(),
    });

    // ── TTS: convert response to audio ──────────────────
    const voiceConfig = this.config.tts.voice ?? {};

    try {
      for await (const audioChunk of this.ttsProvider.synthesize(
        fullResponse,
        voiceConfig
      )) {
        yield {
          type: 'audio_chunk',
          audio: audioChunk,
          format: voiceConfig.outputFormat ?? 'mp3',
        };
      }
      yield { type: 'audio_done' };
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      log.error({ err: error, sessionId }, 'TTS error');
      yield { type: 'error', error };
      return;
    }

    yield {
      type: 'turn_complete',
      userText,
      agentText: fullResponse,
    };
  }
}
