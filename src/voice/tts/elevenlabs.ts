import { request } from 'undici';
import type { TTSProvider, TTSVoiceConfig, TTSConfig } from '../../core/types.js';
import { logger } from '../../utils/logger.js';

const log = logger.child({ module: 'tts:elevenlabs' });

const ELEVENLABS_API = 'https://api.elevenlabs.io/v1';

export class ElevenLabsTTS implements TTSProvider {
  readonly name = 'elevenlabs';
  private apiKey: string;

  constructor(config: TTSConfig) {
    this.apiKey = config.apiKey ?? process.env.ELEVENLABS_API_KEY ?? '';
    if (!this.apiKey) {
      log.warn('No ElevenLabs API key set — TTS will fail');
    }
  }

  async *synthesize(text: string, config: TTSVoiceConfig): AsyncIterable<Buffer> {
    const voiceId = config.voiceId ?? 'EXAVITQu4vr4xnSDxMaL'; // "Sarah" default
    const model = config.model ?? 'eleven_turbo_v2_5';

    const outputFormat = this.mapFormat(config.outputFormat);

    const url = `${ELEVENLABS_API}/text-to-speech/${voiceId}/stream?output_format=${outputFormat}`;

    log.debug({ voiceId, model, format: outputFormat }, 'synthesizing');

    const { statusCode, body } = await request(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'xi-api-key': this.apiKey,
      },
      body: JSON.stringify({
        text,
        model_id: model,
        voice_settings: {
          stability: 0.5,
          similarity_boost: 0.75,
          speed: config.speed ?? 1.0,
        },
      }),
    });

    if (statusCode !== 200) {
      const errText = await body.text();
      throw new Error(`ElevenLabs API error ${statusCode}: ${errText}`);
    }

    // Stream audio chunks from the response body
    for await (const chunk of body) {
      yield Buffer.from(chunk);
    }
  }

  private mapFormat(format?: string): string {
    switch (format) {
      case 'pcm_16000': return 'pcm_16000';
      case 'pcm_24000': return 'pcm_24000';
      case 'mp3': return 'mp3_44100_128';
      case 'mulaw_8000': return 'ulaw_8000';
      default: return 'mp3_44100_128';
    }
  }
}
