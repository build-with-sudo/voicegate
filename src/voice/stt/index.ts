export { DeepgramSTT } from './deepgram.js';

import type { STTProvider, STTConfig } from '../../core/types.js';
import { DeepgramSTT } from './deepgram.js';

export function createSTTProvider(config: STTConfig): STTProvider {
  switch (config.provider) {
    case 'deepgram':
      return new DeepgramSTT(config);
    default:
      throw new Error(`Unknown STT provider "${config.provider}". Available: deepgram`);
  }
}
