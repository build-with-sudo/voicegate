import type { FastifyInstance } from 'fastify';
import type { TransportHandler, VoiceGateway, VoiceGatewayEvent } from '../../core/types.js';
import { logger } from '../../utils/logger.js';

const log = logger.child({ module: 'transport:websocket' });

/**
 * WebSocket transport: clients connect directly and send/receive
 * audio frames or text messages.
 *
 * Protocol:
 * Client → Server:
 *   { type: "audio", audio: "<base64>" }          — raw audio chunk
 *   { type: "text", text: "hello" }                — text input (skip STT)
 *   { type: "config", agent: "claude", ... }       — session config
 *   { type: "end" }                                — end session
 *
 * Server → Client:
 *   { type: "transcript_partial", text: "..." }
 *   { type: "transcript_final", text: "..." }
 *   { type: "agent_token", text: "..." }
 *   { type: "agent_response", text: "..." }
 *   { type: "audio", audio: "<base64>", format: "..." }
 *   { type: "audio_done" }
 *   { type: "turn_complete" }
 *   { type: "error", message: "..." }
 *   { type: "session_created", sessionId: "..." }
 */
export class WebSocketTransport implements TransportHandler {
  readonly name = 'websocket';
  private wsPath: string;

  constructor(opts?: { path?: string }) {
    this.wsPath = opts?.path ?? '/ws';
  }

  async register(server: FastifyInstance, gateway: VoiceGateway): Promise<void> {
    server.get(this.wsPath, { websocket: true }, (socket, request) => {
      log.info('new WebSocket connection');

      let sessionId: string | null = null;
      let sttStream: ReturnType<ReturnType<typeof gateway.getSTT>['startStream']> | null = null;
      let pendingTranscript = '';

      const send = (msg: Record<string, unknown>) => {
        if (socket.readyState === 1) {
          socket.send(JSON.stringify(msg));
        }
      };

      // Default: create a session immediately with the default agent
      const ensureSession = (agentName?: string) => {
        if (sessionId) return sessionId;
        const session = gateway.createSession(agentName ?? '');
        sessionId = session.id;
        send({ type: 'session_created', sessionId: session.id });

        // Start STT
        sttStream = gateway.getSTT().startStream(session);
        setupSTTHandlers();

        return sessionId;
      };

      const setupSTTHandlers = () => {
        if (!sttStream) return;

        sttStream.onPartial((text) => {
          send({ type: 'transcript_partial', text });
        });

        sttStream.onFinal((text) => {
          pendingTranscript += (pendingTranscript ? ' ' : '') + text;
          send({ type: 'transcript_final', text });
        });

        sttStream.onSpeechEnd?.(async () => {
          if (!pendingTranscript.trim() || !sessionId) return;
          const userText = pendingTranscript.trim();
          pendingTranscript = '';
          await processTurn(userText);
        });

        sttStream.onError((err) => {
          send({ type: 'error', message: err.message });
        });
      };

      const processTurn = async (userText: string) => {
        if (!sessionId) return;
        log.info({ sessionId, userText }, 'processing turn');

        try {
          for await (const event of gateway.handleTurn(sessionId, userText)) {
            sendGatewayEvent(event);
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          send({ type: 'error', message: msg });
        }
      };

      const sendGatewayEvent = (event: VoiceGatewayEvent) => {
        switch (event.type) {
          case 'transcript_partial':
          case 'transcript_final':
            send({ type: event.type, text: event.text });
            break;
          case 'agent_token':
            send({ type: 'agent_token', text: event.text });
            break;
          case 'agent_response':
            send({ type: 'agent_response', text: event.text });
            break;
          case 'audio_chunk':
            send({
              type: 'audio',
              audio: event.audio.toString('base64'),
              format: event.format,
            });
            break;
          case 'audio_done':
            send({ type: 'audio_done' });
            break;
          case 'turn_complete':
            send({ type: 'turn_complete' });
            break;
          case 'error':
            send({ type: 'error', message: event.error.message });
            break;
        }
      };

      // Handle incoming messages
      socket.on('message', async (data: Buffer | string) => {
        try {
          const msg = JSON.parse(data.toString());

          switch (msg.type) {
            case 'config':
              ensureSession(msg.agent);
              break;

            case 'audio':
              ensureSession();
              if (sttStream && msg.audio) {
                sttStream.write(Buffer.from(msg.audio, 'base64'));
              }
              break;

            case 'text':
              // Direct text input (skips STT)
              ensureSession();
              if (sessionId && msg.text) {
                await processTurn(msg.text);
              }
              break;

            case 'end':
              if (sttStream) sttStream.close();
              if (sessionId) gateway.endSession(sessionId);
              socket.close();
              break;

            default:
              send({ type: 'error', message: `Unknown message type: ${msg.type}` });
          }
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          send({ type: 'error', message });
        }
      });

      socket.on('close', () => {
        log.info({ sessionId }, 'WebSocket closed');
        if (sttStream) sttStream.close();
        if (sessionId) gateway.endSession(sessionId);
      });
    });

    log.info({ path: this.wsPath }, 'WebSocket transport registered');
  }
}
