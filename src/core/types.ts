/**
 * VoiceGate Core Types
 *
 * The central abstraction: any AI agent becomes voice-enabled
 * by implementing the AgentAdapter interface. Everything else
 * (STT, TTS, transport) is pluggable around that core.
 */

// ─── Agent Adapter ──────────────────────────────────────────

export interface AgentAdapter {
  readonly name: string;

  /** Initialize the adapter (connect, authenticate, etc.) */
  init?(): Promise<void>;

  /** Send a user message and get an agent response. Streaming optional. */
  send(
    message: string,
    session: SessionContext,
    onToken?: (token: string) => void
  ): Promise<string>;

  /** Clean up resources for a session */
  cleanup?(sessionId: string): Promise<void>;
}

export interface AgentAdapterConfig {
  type: string;
  [key: string]: unknown;
}

// ─── STT (Speech-to-Text) ───────────────────────────────────

export interface STTProvider {
  readonly name: string;

  /** Start a streaming transcription session */
  startStream(session: SessionContext): STTStream;
}

export interface STTStream {
  /** Feed raw audio bytes into the stream */
  write(audio: Buffer): void;

  /** Signal end of audio */
  end(): void;

  /** Emitted when a partial transcript is available */
  onPartial(cb: (text: string) => void): void;

  /** Emitted when a final transcript segment is available */
  onFinal(cb: (text: string) => void): void;

  /** Emitted on error */
  onError(cb: (err: Error) => void): void;

  /** Emitted when the user starts speaking (for barge-in) */
  onSpeechStart?(cb: () => void): void;

  /** Emitted on end-of-speech / silence detection */
  onSpeechEnd?(cb: () => void): void;

  /** Tear down */
  close(): void;
}

export interface STTConfig {
  provider: 'deepgram' | 'whisper' | 'custom';
  apiKey?: string;
  model?: string;
  language?: string;
  /** Silence threshold in ms before we consider speech done */
  endpointingMs?: number;
  [key: string]: unknown;
}

// ─── TTS (Text-to-Speech) ───────────────────────────────────

export interface TTSProvider {
  readonly name: string;

  /** Convert text to audio. Returns a stream of audio chunks. */
  synthesize(
    text: string,
    config: TTSVoiceConfig
  ): AsyncIterable<Buffer>;

  /** Some providers support streaming input too */
  synthesizeStream?(config: TTSVoiceConfig): TTSStream;
}

export interface TTSStream {
  /** Feed text tokens as they arrive from the agent */
  write(text: string): void;

  /** Signal end of text */
  end(): void;

  /** Audio chunks as they're generated */
  onAudio(cb: (chunk: Buffer) => void): void;

  /** Playback done */
  onDone(cb: () => void): void;

  onError(cb: (err: Error) => void): void;

  /** Cancel in-progress synthesis (for barge-in) */
  cancel(): void;

  close(): void;
}

export interface TTSConfig {
  provider: 'elevenlabs' | 'openai' | 'deepgram' | 'custom';
  apiKey?: string;
  voice?: TTSVoiceConfig;
  [key: string]: unknown;
}

export interface TTSVoiceConfig {
  voiceId?: string;
  model?: string;
  speed?: number;
  /** Audio format for output */
  outputFormat?: 'pcm_16000' | 'pcm_24000' | 'mp3' | 'opus' | 'mulaw_8000';
}

// ─── Transport ──────────────────────────────────────────────

export interface TransportHandler {
  readonly name: string;

  /** Register routes/handlers with the server */
  register(server: any, gateway: VoiceGateway): Promise<void>;
}

// ─── Session ────────────────────────────────────────────────

export interface SessionContext {
  id: string;
  agentName: string;
  startedAt: Date;
  metadata: Record<string, unknown>;

  /** Conversation history for context */
  turns: ConversationTurn[];

  /** Transport-specific data (e.g. Twilio CallSid) */
  transport: Record<string, unknown>;
}

export interface ConversationTurn {
  role: 'user' | 'assistant';
  content: string;
  timestamp: Date;
  /** Duration of the audio in ms (if applicable) */
  durationMs?: number;
}

// ─── Gateway (top-level orchestrator) ───────────────────────

export interface VoiceGateway {
  /** Get an agent adapter by name */
  getAdapter(name: string): AgentAdapter | undefined;

  /** Get the STT provider */
  getSTT(): STTProvider;

  /** Get the TTS provider */
  getTTS(): TTSProvider;

  /** Get or create a session */
  getSession(id: string): SessionContext | undefined;
  createSession(agentName: string, metadata?: Record<string, unknown>): SessionContext;
  endSession(id: string): void;

  /** The full pipeline: audio in → transcribe → agent → synthesize → audio out */
  handleTurn(
    sessionId: string,
    userText: string,
  ): AsyncIterable<VoiceGatewayEvent>;
}

// ─── Events ─────────────────────────────────────────────────

export type VoiceGatewayEvent =
  | { type: 'transcript_partial'; text: string }
  | { type: 'transcript_final'; text: string }
  | { type: 'agent_token'; text: string }
  | { type: 'agent_response'; text: string }
  | { type: 'audio_chunk'; audio: Buffer; format: string }
  | { type: 'audio_done' }
  | { type: 'turn_complete'; userText: string; agentText: string }
  | { type: 'error'; error: Error }
  | { type: 'barge_in' };

// ─── Config ─────────────────────────────────────────────────

export interface VoiceGateConfig {
  /** Server port */
  port: number;

  /** Public URL (for Twilio webhooks etc.) */
  publicUrl?: string;

  /** STT configuration */
  stt: STTConfig;

  /** TTS configuration */
  tts: TTSConfig;

  /** Agent adapters */
  agents: Record<string, AgentAdapterConfig>;

  /** Default agent to use when none specified */
  defaultAgent: string;

  /** Transport-specific configs */
  transports?: {
    twilio?: {
      accountSid?: string;
      authToken?: string;
      phoneNumber?: string;
    };
    websocket?: {
      path?: string;
    };
    webrtc?: {
      stunServers?: string[];
    };
  };

  /** Session config */
  session?: {
    /** Max idle time before session cleanup (ms) */
    maxIdleMs?: number;
    /** Max conversation turns to keep in context */
    maxTurns?: number;
    /** System prompt prepended to agent context */
    systemPrompt?: string;
  };
}
