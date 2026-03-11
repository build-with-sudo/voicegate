export { ElevenLabsTTS } from './elevenlabs.js';
export { OpenAITTS } from './openai.js';

import type { TTSProvider, TTSConfig } from '../../core/types.js';
import { ElevenLabsTTS } from './elevenlabs.js';
import { OpenAITTS } from './openai.js';

export function createTTSProvider(config: TTSConfig): TTSProvider {
  switch (config.provider) {
    case 'elevenlabs':
      return new ElevenLabsTTS(config);
    case 'openai':
      return new OpenAITTS(config);
    default:
      throw new Error(`Unknown TTS provider "${config.provider}". Available: elevenlabs, openai`);
  }
}
