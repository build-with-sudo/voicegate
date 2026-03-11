import type { FastifyInstance } from 'fastify';
import type { TransportHandler, VoiceGateway } from '../../core/types.js';
import { logger } from '../../utils/logger.js';

const log = logger.child({ module: 'transport:webrtc' });

/**
 * WebRTC transport: provides a signaling server for browser-based
 * voice connections. The actual audio flows peer-to-peer, with
 * the server acting as a media relay via a simple WebSocket
 * signaling channel.
 *
 * This is a lightweight signaling layer — for production, you'd
 * want a proper TURN server and SFU. But this gets the browser
 * demo working.
 *
 * Flow:
 * 1. Client fetches /webrtc/config to get ICE servers
 * 2. Client connects to /webrtc/signal via WebSocket
 * 3. SDP offer/answer exchange happens over the signaling WS
 * 4. Once connected, audio arrives as raw PCM over a DataChannel
 *    (or via the WebSocket transport as a fallback)
 */
export class WebRTCTransport implements TransportHandler {
  readonly name = 'webrtc';
  private stunServers: string[];

  constructor(opts?: { stunServers?: string[] }) {
    this.stunServers = opts?.stunServers ?? [
      'stun:stun.l.google.com:19302',
      'stun:stun1.l.google.com:19302',
    ];
  }

  async register(server: FastifyInstance, gateway: VoiceGateway): Promise<void> {
    // ── ICE config endpoint ──
    server.get('/webrtc/config', async (_request, reply) => {
      reply.send({
        iceServers: this.stunServers.map((url) => ({ urls: url })),
        // In production, you'd include TURN credentials here
      });
    });

    // ── Signaling WebSocket ──
    // In this simplified version, we fall back to sending audio
    // over the WebSocket just like the regular WS transport,
    // but with WebRTC-style session setup. A full implementation
    // would use node-webrtc or mediasoup for proper media handling.
    server.get('/webrtc/signal', { websocket: true }, (socket, _request) => {
      log.info('WebRTC signaling connection');

      let sessionId: string | null = null;

      const send = (msg: Record<string, unknown>) => {
        if (socket.readyState === 1) {
          socket.send(JSON.stringify(msg));
        }
      };

      socket.on('message', async (data: Buffer | string) => {
        try {
          const msg = JSON.parse(data.toString());

          switch (msg.type) {
            case 'offer':
              // For now, acknowledge the offer and tell client
              // to fall back to WebSocket audio transport
              const session = gateway.createSession(msg.agent ?? '');
              sessionId = session.id;

              send({
                type: 'session_created',
                sessionId: session.id,
                // Tell the client to use WS audio as fallback
                fallback: 'websocket',
                message: 'WebRTC media relay not yet implemented — use /ws for audio',
              });
              break;

            case 'candidate':
              // ICE candidate exchange — would forward to peer in full impl
              log.debug({ sessionId }, 'received ICE candidate');
              break;

            case 'end':
              if (sessionId) gateway.endSession(sessionId);
              socket.close();
              break;
          }
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          send({ type: 'error', message });
        }
      });

      socket.on('close', () => {
        if (sessionId) gateway.endSession(sessionId);
      });
    });

    log.info('WebRTC signaling transport registered at /webrtc/*');
    log.info('NOTE: Full WebRTC media relay requires node-webrtc or mediasoup — using WS fallback');
  }
}
