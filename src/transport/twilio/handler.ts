import type { FastifyInstance } from 'fastify';
import type { TransportHandler, VoiceGateway } from '../../core/types.js';
import { logger } from '../../utils/logger.js';

const log = logger.child({ module: 'transport:twilio' });

/**
 * Twilio transport: handles inbound calls via TwiML and
 * bidirectional audio via Twilio Media Streams (WebSocket).
 */
export class TwilioTransport implements TransportHandler {
  readonly name = 'twilio';

  async register(server: FastifyInstance, gateway: VoiceGateway): Promise<void> {
    // ── Webhook: Twilio calls this when a call comes in ──
    server.post('/twilio/voice', async (request, reply) => {
      const body = request.body as any;
      const callSid = body?.CallSid ?? 'unknown';
      const from = body?.From ?? 'unknown';

      log.info({ callSid, from }, 'incoming Twilio call');

      // Create a session for this call
      const session = gateway.createSession('', {
        callSid,
        from,
        transport: 'twilio',
      });
      session.transport.callSid = callSid;

      // Respond with TwiML that connects to our Media Stream
      const host = request.headers.host ?? 'localhost';
      const protocol = request.headers['x-forwarded-proto'] ?? 'wss';
      const wsUrl = `${protocol === 'https' ? 'wss' : 'ws'}://${host}/twilio/media-stream/${session.id}`;

      const twiml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Connect>
    <Stream url="${wsUrl}">
      <Parameter name="sessionId" value="${session.id}" />
    </Stream>
  </Connect>
</Response>`;

      reply.type('text/xml').send(twiml);
    });

    // ── WebSocket: Twilio sends/receives audio here ──
    server.get(
      '/twilio/media-stream/:sessionId',
      { websocket: true },
      (socket, request) => {
        const sessionId = (request.params as any).sessionId;
        const session = gateway.getSession(sessionId);

        if (!session) {
          log.error({ sessionId }, 'session not found for media stream');
          socket.close();
          return;
        }

        log.info({ sessionId }, 'Twilio media stream connected');

        let streamSid: string | null = null;
        const sttStream = gateway.getSTT().startStream(session);
        let pendingTranscript = '';

        // Handle final transcripts → agent → TTS → audio back
        sttStream.onFinal(async (text) => {
          pendingTranscript += (pendingTranscript ? ' ' : '') + text;
        });

        // On silence (speech end), send accumulated transcript to agent
        sttStream.onSpeechEnd?.(async () => {
          if (!pendingTranscript.trim()) return;

          const userText = pendingTranscript.trim();
          pendingTranscript = '';

          log.info({ sessionId, userText }, 'processing turn');

          try {
            for await (const event of gateway.handleTurn(sessionId, userText)) {
              if (event.type === 'audio_chunk' && streamSid) {
                // Send audio back to Twilio as mulaw base64
                const payload = event.audio.toString('base64');
                socket.send(
                  JSON.stringify({
                    event: 'media',
                    streamSid,
                    media: { payload },
                  })
                );
              }
            }

            // Signal we're done speaking
            if (streamSid) {
              socket.send(
                JSON.stringify({ event: 'mark', streamSid, mark: { name: 'turn_complete' } })
              );
            }
          } catch (err) {
            log.error({ err, sessionId }, 'error processing turn');
          }
        });

        sttStream.onError((err) => {
          log.error({ err, sessionId }, 'STT error');
        });

        // Handle incoming Twilio messages
        socket.on('message', (data: Buffer | string) => {
          try {
            const msg = JSON.parse(data.toString());

            switch (msg.event) {
              case 'connected':
                log.debug({ sessionId }, 'twilio stream connected');
                break;

              case 'start':
                streamSid = msg.start?.streamSid ?? null;
                log.info({ sessionId, streamSid }, 'twilio stream started');
                break;

              case 'media':
                // Decode mulaw audio from Twilio and feed to STT
                const audioPayload = Buffer.from(msg.media.payload, 'base64');
                sttStream.write(audioPayload);
                break;

              case 'stop':
                log.info({ sessionId }, 'twilio stream stopped');
                sttStream.end();
                break;
            }
          } catch (err) {
            log.error({ err, sessionId }, 'error parsing twilio message');
          }
        });

        socket.on('close', () => {
          log.info({ sessionId }, 'twilio media stream closed');
          sttStream.close();
          gateway.endSession(sessionId);
        });
      }
    );

    // ── Status callback ──
    server.post('/twilio/status', async (request, reply) => {
      const body = request.body as any;
      log.debug({ callSid: body?.CallSid, status: body?.CallStatus }, 'twilio status');
      reply.send({ ok: true });
    });

    log.info('Twilio transport registered at /twilio/*');
  }
}
