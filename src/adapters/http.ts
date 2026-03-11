import { request } from 'undici';
import type { AgentAdapter, AgentAdapterConfig, SessionContext } from '../core/types.js';
import { logger } from '../utils/logger.js';

const log = logger.child({ module: 'adapter:http' });

interface HttpConfig extends AgentAdapterConfig {
  type: 'http';
  /** The endpoint URL to POST to */
  url: string;
  /** HTTP method (default POST) */
  method?: string;
  /** Additional headers */
  headers?: Record<string, string>;
  /**
   * How to extract the response text from the JSON body.
   * Uses dot notation, e.g. "choices.0.message.content" or "response" or "text"
   * Default: tries "response", "text", "content", "message", or returns full body.
   */
  responsePath?: string;
  /** Request body template. {{message}} and {{history}} are replaced. */
  bodyTemplate?: Record<string, unknown>;
  /** Timeout in ms */
  timeoutMs?: number;
}

export class HttpAdapter implements AgentAdapter {
  readonly name = 'http';
  private config: HttpConfig;

  constructor(config: HttpConfig) {
    this.config = config;
    if (!config.url) {
      throw new Error('HttpAdapter requires a "url" in config');
    }
  }

  async send(
    message: string,
    session: SessionContext,
    _onToken?: (token: string) => void
  ): Promise<string> {
    const history = session.turns.map((t) => ({
      role: t.role,
      content: t.content,
    }));

    // Build request body
    let body: Record<string, unknown>;
    if (this.config.bodyTemplate) {
      body = JSON.parse(
        JSON.stringify(this.config.bodyTemplate)
          .replace(/"\{\{message\}\}"/g, JSON.stringify(message))
          .replace(/"\{\{history\}\}"/g, JSON.stringify(history))
      );
    } else {
      body = {
        message,
        history,
        session_id: session.id,
        metadata: session.metadata,
      };
    }

    log.debug({ url: this.config.url, body }, 'sending to HTTP agent');

    const { statusCode, body: resBody } = await request(this.config.url, {
      method: (this.config.method ?? 'POST') as any,
      headers: {
        'Content-Type': 'application/json',
        ...this.config.headers,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.config.timeoutMs ?? 30_000),
    });

    const responseText = await resBody.text();

    if (statusCode < 200 || statusCode >= 300) {
      throw new Error(`HTTP agent returned ${statusCode}: ${responseText}`);
    }

    // Try to parse as JSON and extract response
    try {
      const json = JSON.parse(responseText);
      return extractByPath(json, this.config.responsePath) ?? responseText;
    } catch {
      // Not JSON, return raw text
      return responseText;
    }
  }
}

/** Extract a value from a nested object by dot-path like "a.b.0.c" */
function extractByPath(obj: any, path?: string): string | undefined {
  if (path) {
    let current = obj;
    for (const key of path.split('.')) {
      if (current == null) return undefined;
      current = current[key];
    }
    return typeof current === 'string' ? current : JSON.stringify(current);
  }

  // Auto-detect common response shapes
  for (const key of ['response', 'text', 'content', 'message', 'output', 'reply']) {
    if (typeof obj[key] === 'string') return obj[key];
  }

  return undefined;
}
