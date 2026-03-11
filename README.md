# 🎙️ VoiceGate

**Give any AI agent a voice. Phone, browser, or WebSocket.**

VoiceGate is an open-source voice gateway that sits between your users and any AI agent — Claude, GPT, OpenClaw, LangGraph, a local Python script, or any HTTP endpoint. You write zero voice code. Just point VoiceGate at your agent and your users can talk to it.

```
┌──────────┐     ┌─────────────────────────────────────────┐     ┌──────────┐
│  Phone   │────▶│              VoiceGate                  │────▶│  Claude  │
│  Browser │────▶│  STT ──▶ Agent Adapter ──▶ TTS          │────▶│  GPT-4o  │
│  App     │────▶│  Deepgram    ↕           ElevenLabs     │────▶│  OpenClaw │
│  WebSocket────▶│           Any Agent      OpenAI TTS     │────▶│  HTTP API │
└──────────┘     └─────────────────────────────────────────┘     └──────────┘
```

## Why VoiceGate?

The voice AI space is full of closed platforms that lock you into their agent stack. VoiceGate flips that: **bring your own agent, we handle the voice.**

- **Agent-agnostic** — Claude, GPT, OpenClaw, LangGraph, any HTTP endpoint, or a local CLI script
- **Transport-agnostic** — Twilio phone numbers, WebSocket, WebRTC (with WS fallback)
- **STT/TTS pluggable** — Deepgram, ElevenLabs, OpenAI TTS, bring your own
- **One YAML config** — define your agent, voice, and transport in a single file
- **Open source** — MIT licensed, self-hosted, no vendor lock-in

## Quickstart

```bash
# Clone and install
git clone https://github.com/YOUR_USERNAME/voicegate.git
cd voicegate
npm install

# Configure
cp .env.example .env
# Add your API keys to .env (at minimum: DEEPGRAM_API_KEY + ELEVENLABS_API_KEY + ANTHROPIC_API_KEY)

cp voicegate.example.yml voicegate.yml
# Edit voicegate.yml if you want to change agents/voices/settings

# Run
npm run dev
```

VoiceGate is now running on `http://localhost:3000`. You can:

1. **WebSocket** — Connect to `ws://localhost:3000/ws` and send audio/text
2. **Twilio** — Point your Twilio phone number's webhook at `https://your-domain/twilio/voice`
3. **WebRTC** — Connect to `/webrtc/signal` for browser-based voice (WS audio fallback)
4. **Health check** — `GET /` returns server info and available agents

## Agent Adapters

The core differentiator. Each adapter translates between VoiceGate's simple interface and your agent's protocol.

### Claude (Anthropic)

```yaml
agents:
  claude:
    type: claude
    model: claude-sonnet-4-20250514
    systemPrompt: "You are a concise voice assistant."
```

### OpenAI GPT

```yaml
agents:
  gpt:
    type: openai
    model: gpt-4o
```

### Any HTTP Endpoint

Works with OpenClaw, LangServe, Flask, FastAPI, Express — anything that accepts POST and returns text.

```yaml
agents:
  my-agent:
    type: http
    url: http://localhost:8080/chat
    headers:
      Authorization: "Bearer ${MY_TOKEN}"
    responsePath: response.text  # dot-path to extract text from JSON response
    bodyTemplate:
      message: "{{message}}"
      history: "{{history}}"
```

### Local CLI Agent (stdin/stdout)

Run any local script as a voice agent. VoiceGate sends text to stdin, reads response from stdout.

```yaml
agents:
  local:
    type: stdio
    command: python
    args: [my_agent.py]
    cwd: /path/to/agent
```

## WebSocket Protocol

Connect to `/ws` and exchange JSON messages:

```javascript
const ws = new WebSocket('ws://localhost:3000/ws');

// Send text (skips STT)
ws.send(JSON.stringify({ type: 'text', text: 'Hello!' }));

// Send audio (base64 encoded PCM/mulaw)
ws.send(JSON.stringify({ type: 'audio', audio: base64AudioData }));

// Receive events
ws.onmessage = (event) => {
  const msg = JSON.parse(event.data);
  switch (msg.type) {
    case 'transcript_partial':  // Real-time STT partial result
    case 'transcript_final':    // Final STT result
    case 'agent_response':      // Full agent response text
    case 'audio':               // Audio chunk (base64)
    case 'audio_done':          // Agent done speaking
    case 'turn_complete':       // Full turn complete
    case 'error':               // Something went wrong
  }
};
```

## Architecture

```
src/
├── core/
│   ├── types.ts          # All interfaces — the contract
│   ├── gateway.ts        # Main orchestrator: STT → Agent → TTS
│   └── session.ts        # Session management with GC
├── adapters/
│   ├── claude.ts         # Anthropic Claude adapter
│   ├── openai.ts         # OpenAI GPT adapter
│   ├── http.ts           # Generic HTTP endpoint adapter
│   └── stdio.ts          # Local CLI agent adapter
├── voice/
│   ├── stt/
│   │   └── deepgram.ts   # Deepgram real-time STT
│   └── tts/
│       ├── elevenlabs.ts # ElevenLabs streaming TTS
│       └── openai.ts     # OpenAI TTS
├── transport/
│   ├── twilio/           # Twilio voice + Media Streams
│   ├── websocket/        # Direct WebSocket connections
│   └── webrtc/           # WebRTC signaling (WS fallback)
├── config/
│   └── loader.ts         # YAML config with env var resolution
└── index.ts              # Server entry point
```

## Adding a Custom Adapter

Implement the `AgentAdapter` interface:

```typescript
import type { AgentAdapter, SessionContext } from './core/types';

export class MyAdapter implements AgentAdapter {
  readonly name = 'my-agent';

  async send(
    message: string,
    session: SessionContext,
    onToken?: (token: string) => void
  ): Promise<string> {
    // Call your agent, return the response text
    const response = await myAgent.chat(message);
    return response;
  }
}
```

Then register it in `src/adapters/index.ts`.

## Roadmap

- [ ] Barge-in support (interrupt agent while it's speaking)
- [ ] Whisper STT provider
- [ ] Deepgram TTS provider
- [ ] Full WebRTC media relay (mediasoup/node-webrtc)
- [ ] OpenClaw native adapter (MCP protocol)
- [ ] LangGraph adapter
- [ ] CrewAI adapter
- [ ] Voice activity detection tuning UI
- [ ] Conversation recording & export
- [ ] Multi-agent routing (route by intent)
- [ ] Embeddable browser widget (`<script>` tag)
- [ ] Docker image
- [ ] One-click deploy (Railway, Render, Fly.io)

## License

MIT
