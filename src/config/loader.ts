import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import yaml from 'js-yaml';
import { z } from 'zod';
import type { VoiceGateConfig } from '../core/types.js';

const ConfigSchema = z.object({
  port: z.number().default(3000),
  publicUrl: z.string().optional(),

  stt: z.object({
    provider: z.enum(['deepgram', 'whisper', 'custom']).default('deepgram'),
    apiKey: z.string().optional(),
    model: z.string().optional(),
    language: z.string().default('en'),
    endpointingMs: z.number().default(300),
  }),

  tts: z.object({
    provider: z.enum(['elevenlabs', 'openai', 'deepgram', 'custom']).default('elevenlabs'),
    apiKey: z.string().optional(),
    voice: z.object({
      voiceId: z.string().optional(),
      model: z.string().optional(),
      speed: z.number().default(1.0),
      outputFormat: z.string().default('mp3'),
    }).optional(),
  }),

  agents: z.record(z.object({
    type: z.string(),
  }).passthrough()),

  defaultAgent: z.string(),

  transports: z.object({
    twilio: z.object({
      accountSid: z.string().optional(),
      authToken: z.string().optional(),
      phoneNumber: z.string().optional(),
    }).optional(),
    websocket: z.object({
      path: z.string().default('/ws'),
    }).optional(),
    webrtc: z.object({
      stunServers: z.array(z.string()).optional(),
    }).optional(),
  }).optional(),

  session: z.object({
    maxIdleMs: z.number().default(600_000),
    maxTurns: z.number().default(50),
    systemPrompt: z.string().optional(),
  }).optional(),
});

export function loadConfig(configPath?: string): VoiceGateConfig {
  // Try multiple locations
  const paths = configPath
    ? [configPath]
    : [
        './voicegate.yml',
        './voicegate.yaml',
        './config/voicegate.yml',
        resolve(process.env.HOME ?? '', '.voicegate/config.yml'),
      ];

  for (const p of paths) {
    if (existsSync(p)) {
      const raw = readFileSync(p, 'utf-8');
      const parsed = yaml.load(raw) as Record<string, unknown>;
      return ConfigSchema.parse(resolveEnvVars(parsed)) as VoiceGateConfig;
    }
  }

  // Return a sensible default config
  return ConfigSchema.parse({
    port: parseInt(process.env.PORT ?? '3000', 10),
    stt: { provider: 'deepgram' },
    tts: { provider: 'elevenlabs' },
    agents: {
      claude: { type: 'claude' },
    },
    defaultAgent: 'claude',
  }) as VoiceGateConfig;
}

/**
 * Recursively replace ${ENV_VAR} patterns in config values
 * with their environment variable counterparts.
 */
function resolveEnvVars(obj: any): any {
  if (typeof obj === 'string') {
    return obj.replace(/\$\{(\w+)\}/g, (_, name) => process.env[name] ?? '');
  }
  if (Array.isArray(obj)) {
    return obj.map(resolveEnvVars);
  }
  if (obj && typeof obj === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(obj)) {
      result[key] = resolveEnvVars(value);
    }
    return result;
  }
  return obj;
}
