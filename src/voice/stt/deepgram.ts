import { createClient, LiveTranscriptionEvents } from '@deepgram/sdk';
import type { STTProvider, STTStream, STTConfig, SessionContext } from '../core/types.js';
import { logger } from '../utils/logger.js';
import { EventEmitter } from 'node:events';

const log = logger.child({ module: 'stt:deepgram' });

export class DeepgramSTT implements STTProvider {
  readonly name = 'deepgram';
  private apiKey: string;
  private model: string;
  private language: string;
  private endpointingMs: number;

  constructor(config: STTConfig) {
    this.apiKey = config.apiKey ?? process.env.DEEPGRAM_API_KEY ?? '';
    this.model = (config.model as string) ?? 'nova-2';
    this.language = config.language ?? 'en';
    this.endpointingMs = config.endpointingMs ?? 300;

    if (!this.apiKey) {
      log.warn('No Deepgram API key set — STT will fail');
    }
  }

  startStream(_session: SessionContext): STTStream {
    const deepgram = createClient(this.apiKey);

    const connection = deepgram.listen.live({
      model: this.model,
      language: this.language,
      smart_format: true,
      interim_results: true,
      endpointing: this.endpointingMs,
      utterance_end_ms: 1000,
      vad_events: true,
    });

    return new DeepgramSTTStream(connection);
  }
}

class DeepgramSTTStream implements STTStream {
  private emitter = new EventEmitter();
  private connection: any;
  private closed = false;

  constructor(connection: any) {
    this.connection = connection;

    connection.on(LiveTranscriptionEvents.Open, () => {
      log.debug('deepgram connection opened');
    });

    connection.on(LiveTranscriptionEvents.Transcript, (data: any) => {
      const transcript = data.channel?.alternatives?.[0]?.transcript ?? '';
      if (!transcript) return;

      if (data.is_final) {
        this.emitter.emit('final', transcript);
      } else {
        this.emitter.emit('partial', transcript);
      }
    });

    connection.on(LiveTranscriptionEvents.SpeechStarted, () => {
      this.emitter.emit('speech_start');
    });

    connection.on(LiveTranscriptionEvents.UtteranceEnd, () => {
      this.emitter.emit('speech_end');
    });

    connection.on(LiveTranscriptionEvents.Error, (err: Error) => {
      log.error({ err }, 'deepgram stream error');
      this.emitter.emit('error', err);
    });

    connection.on(LiveTranscriptionEvents.Close, () => {
      log.debug('deepgram connection closed');
    });
  }

  write(audio: Buffer): void {
    if (!this.closed) {
      this.connection.send(audio);
    }
  }

  end(): void {
    if (!this.closed) {
      this.closed = true;
      this.connection.requestClose();
    }
  }

  onPartial(cb: (text: string) => void): void {
    this.emitter.on('partial', cb);
  }

  onFinal(cb: (text: string) => void): void {
    this.emitter.on('final', cb);
  }

  onError(cb: (err: Error) => void): void {
    this.emitter.on('error', cb);
  }

  onSpeechStart(cb: () => void): void {
    this.emitter.on('speech_start', cb);
  }

  onSpeechEnd(cb: () => void): void {
    this.emitter.on('speech_end', cb);
  }

  close(): void {
    this.end();
    this.emitter.removeAllListeners();
  }
}
