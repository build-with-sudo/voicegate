#!/usr/bin/env node
import { createServer } from './index.js';

const args = process.argv.slice(2);
const configPath = args.find((a) => !a.startsWith('-')) ?? undefined;

createServer(configPath).catch((err) => {
  console.error('Fatal:', err.message);
  process.exit(1);
});
