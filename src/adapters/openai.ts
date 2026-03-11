import OpenAI from 'openai';
import type { AgentAdapter, AgentAdapterConfig, SessionContext } from '../core/types.js';
import { logger } from '../utils/logger.js';

const log = logger.child({ module: 'adapter:openai' });

interface OpenAIConfig extends AgentAdapterConfig {
  type: 'openai';
  apiKey?: string;
  model?: string;
  maxTokens?: number;
  systemPrompt?: string;
}

export class OpenAIAdapter implements AgentAdapter {
  readonly name = 'openai';
  private client!: OpenAI;
  private model: string;
  private maxTokens: number;
  private systemPrompt: string;

  constructor(private config: OpenAIConfig) {
    this.model = config.model ?? 'gpt-4o';
    this.maxTokens = config.maxTokens ?? 1024;
    this.systemPrompt = config.systemPrompt ??
      'You are a helpful voice assistant. Keep responses concise and conversational — the user is listening, not reading. Aim for 1-3 sentences unless asked for more detail.';
  }

  async init(): Promise<void> {
    this.client = new OpenAI({
      apiKey: this.config.apiKey ?? process.env.OPENAI_API_KEY,
    });
    log.info({ model: this.model }, 'OpenAI adapter initialized');
  }

  async send(
    message: string,
    session: SessionContext,
    onToken?: (token: string) => void
  ): Promise<string> {
    const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
      { role: 'system', content: this.systemPrompt },
      ...session.turns.map((turn) => ({
        role: turn.role as 'user' | 'assistant',
        content: turn.content,
      })),
      { role: 'user', content: message },
    ];

    if (onToken) {
      let fullText = '';
      const stream = await this.client.chat.completions.create({
        model: this.model,
        max_tokens: this.maxTokens,
        messages,
        stream: true,
      });

      for await (const chunk of stream) {
        const text = chunk.choices[0]?.delta?.content ?? '';
        if (text) {
          fullText += text;
          onToken(text);
        }
      }

      return fullText;
    } else {
      const response = await this.client.chat.completions.create({
        model: this.model,
        max_tokens: this.maxTokens,
        messages,
      });

      return response.choices[0]?.message?.content ?? '';
    }
  }
}
