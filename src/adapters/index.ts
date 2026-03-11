export { ClaudeAdapter } from './claude.js';
export { OpenAIAdapter } from './openai.js';
export { HttpAdapter } from './http.js';
export { StdioAdapter } from './stdio.js';

import type { AgentAdapter, AgentAdapterConfig } from '../core/types.js';
import { ClaudeAdapter } from './claude.js';
import { OpenAIAdapter } from './openai.js';
import { HttpAdapter } from './http.js';
import { StdioAdapter } from './stdio.js';

/**
 * Create an adapter from a config block.
 * This is the plugin registry — add new adapters here.
 */
export function createAdapter(
  name: string,
  config: AgentAdapterConfig
): AgentAdapter {
  switch (config.type) {
    case 'claude':
      return new ClaudeAdapter(config);
    case 'openai':
      return new OpenAIAdapter(config);
    case 'http':
      return new HttpAdapter(config);
    case 'stdio':
      return new StdioAdapter(config);
    default:
      throw new Error(
        `Unknown adapter type "${config.type}". ` +
        `Available: claude, openai, http, stdio`
      );
  }
}
