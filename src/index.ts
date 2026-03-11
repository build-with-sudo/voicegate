import Fastify from 'fastify';
import fastifyWebsocket from '@fastify/websocket';
import fastifyCors from '@fastify/cors';
import 'dotenv/config';

import { Gateway } from './core/gateway.js';
import { loadConfig } from './config/loader.js';
import { createAdapter } from './adapters/index.js';
import { createSTTProvider } from './voice/stt/index.js';
import { createTTSProvider } from './voice/tts/index.js';
import { TwilioTransport } from './transport/twilio/handler.js';
import { WebSocketTransport } from './transport/websocket/handler.js';
import { WebRTCTransport } from './transport/webrtc/handler.js';
import { logger } from './utils/logger.js';

const log = logger.child({ module: 'server' });

export async function createServer(configPath?: string) {
  const config = loadConfig(configPath);

  // ── Create Fastify server ──
  const server = Fastify({ logger: false });
  await server.register(fastifyWebsocket);
  await server.register(fastifyCors, { origin: '*' });

  // Parse form-encoded bodies (Twilio sends these)
  server.addContentTypeParser(
    'application/x-www-form-urlencoded',
    { parseAs: 'string' },
    (req, body, done) => {
      try {
        const params = new URLSearchParams(body as string);
        done(null, Object.fromEntries(params));
      } catch (err) {
        done(err as Error, undefined);
      }
    }
  );

  // ── Build the gateway ──
  const gateway = new Gateway(config);

  // Register agent adapters
  for (const [name, adapterConfig] of Object.entries(config.agents)) {
    const adapter = createAdapter(name, adapterConfig);
    if (adapter.init) await adapter.init();
    gateway.registerAdapter(name, adapter);
  }

  // Set up STT & TTS
  gateway.setSTT(createSTTProvider(config.stt));
  gateway.setTTS(createTTSProvider(config.tts));

  // ── Register transports ──
  const twilio = new TwilioTransport();
  await twilio.register(server, gateway);

  const ws = new WebSocketTransport({ path: config.transports?.websocket?.path });
  await ws.register(server, gateway);

  const webrtc = new WebRTCTransport({
    stunServers: config.transports?.webrtc?.stunServers,
  });
  await webrtc.register(server, gateway);

  // ── Health check / info ──
  server.get('/', async () => ({
    name: 'voicegate',
    version: '0.1.0',
    status: 'running',
    agents: Object.keys(config.agents),
    defaultAgent: config.defaultAgent,
    transports: {
      twilio: '/twilio/voice',
      websocket: config.transports?.websocket?.path ?? '/ws',
      webrtc: '/webrtc/signal',
    },
  }));

  server.get('/health', async () => ({ ok: true }));

  // ── Start ──
  gateway.start();

  await server.listen({ port: config.port, host: '0.0.0.0' });

  log.info(`
╔══════════════════════════════════════════════════╗
║                  VOICEGATE v0.1.0                ║
╠══════════════════════════════════════════════════╣
║  Server:     http://localhost:${String(config.port).padEnd(5)}              ║
║  WebSocket:  ws://localhost:${String(config.port).padEnd(5)}/ws             ║
║  Twilio:     POST /twilio/voice                  ║
║  WebRTC:     /webrtc/signal                      ║
║  Agents:     ${Object.keys(config.agents).join(', ').padEnd(35)}║
║  STT:        ${config.stt.provider.padEnd(35)}║
║  TTS:        ${config.tts.provider.padEnd(35)}║
╚══════════════════════════════════════════════════╝`);

  return { server, gateway };
}

// Run directly
if (process.argv[1]?.endsWith('index.ts') || process.argv[1]?.endsWith('index.js')) {
  createServer().catch((err) => {
    log.error(err, 'Failed to start server');
    process.exit(1);
  });
}
