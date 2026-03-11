import Anthropic from '@anthropic-ai/sdk';
import type { AgentAdapter, AgentAdapterConfig, SessionContext } from '../core/types.js';
import { logger } from '../utils/logger.js';

const log = logger.child({ module: 'adapter:claude' });

interface ClaudeConfig extends AgentAdapterConfig {
  type: 'claude';
  apiKey?: string;
  model?: string;
  maxTokens?: number;
  systemPrompt?: string;
}

export class ClaudeAdapter implements AgentAdapter {
  readonly name = 'claude';
  private client!: Anthropic;
  private model: string;
  private maxTokens: number;
  private systemPrompt: string;

  constructor(private config: ClaudeConfig) {
    this.model = config.model ?? 'claude-sonnet-4-20250514';
    this.maxTokens = config.maxTokens ?? 1024;
    this.systemPrompt = config.systemPrompt ??
      'You are a helpful voice assistant. Keep responses concise and conversational — the user is listening, not reading. Aim for 1-3 sentences unless asked for more detail.';
  }

  async init(): Promise<void> {
    this.client = new Anthropic({
      apiKey: this.config.apiKey ?? process.env.ANTHROPIC_API_KEY,
    });
    log.info({ model: this.model }, 'Claude adapter initialized');
  }

  async send(
    message: string,
    session: SessionContext,
    onToken?: (token: string) => void
  ): Promise<string> {
    // Build message history from session turns
    const messages = session.turns.map((turn) => ({
      role: turn.role as 'user' | 'assistant',
      content: turn.content,
    }));

    // Add current message
    messages.push({ role: 'user', content: message });

    if (onToken) {
      // Streaming mode
      let fullText = '';
      const stream = this.client.messages.stream({
        model: this.model,
        max_tokens: this.maxTokens,
        system: this.systemPrompt,
        messages,
      });

      for await (const event of stream) {
        if (
          event.type === 'content_block_delta' &&
          event.delta.type === 'text_delta'
        ) {
          const text = event.delta.text;
          fullText += text;
          onToken(text);
        }
      }

      return fullText;
    } else {
      // Non-streaming
      const response = await this.client.messages.create({
        model: this.model,
        max_tokens: this.maxTokens,
        system: this.systemPrompt,
        messages,
      });

      return response.content
        .filter((block) => block.type === 'text')
        .map((block) => block.text)
        .join('');
    }
  }
}
