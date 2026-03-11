import OpenAI from 'openai';
import type { TTSProvider, TTSVoiceConfig, TTSConfig } from '../../core/types.js';
import { logger } from '../../utils/logger.js';

const log = logger.child({ module: 'tts:openai' });

export class OpenAITTS implements TTSProvider {
  readonly name = 'openai';
  private client!: OpenAI;

  constructor(config: TTSConfig) {
    this.client = new OpenAI({
      apiKey: config.apiKey ?? process.env.OPENAI_API_KEY,
    });
  }

  async *synthesize(text: string, config: TTSVoiceConfig): AsyncIterable<Buffer> {
    const voice = (config.voiceId ?? 'alloy') as any;
    const model = config.model ?? 'tts-1';
    const speed = config.speed ?? 1.0;
    const format = this.mapFormat(config.outputFormat);

    log.debug({ voice, model, format }, 'synthesizing');

    const response = await this.client.audio.speech.create({
      model,
      voice,
      input: text,
      speed,
      response_format: format as any,
    });

    // The response is a ReadableStream
    const buffer = Buffer.from(await response.arrayBuffer());

    // Yield in chunks for streaming
    const chunkSize = 4096;
    for (let i = 0; i < buffer.length; i += chunkSize) {
      yield buffer.subarray(i, Math.min(i + chunkSize, buffer.length));
    }
  }

  private mapFormat(format?: string): string {
    switch (format) {
      case 'pcm_16000':
      case 'pcm_24000':
        return 'pcm';
      case 'mp3': return 'mp3';
      case 'opus': return 'opus';
      default: return 'mp3';
    }
  }
}
