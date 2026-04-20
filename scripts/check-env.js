#!/usr/bin/env node
/**
 * check-env.js
 * Validates that every required environment variable is present in each
 * package's .env file before the services try to start.
 *
 * Usage:  node scripts/check-env.js
 * Exit 0 = all good.  Exit 1 = missing vars (list printed to stderr).
 */

import { existsSync, readFileSync } from 'fs';
import { resolve, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const ROOT = resolve(__dirname, '..');

// ─── Required vars per service ───────────────────────────────────────────────

const REQUIRED = {
  'audio-gateway': [
    'ELEVENLABS_API_KEY',
    'REDIS_URL',
    'AUDIO_GATEWAY_PORT',
    'VAD_MODEL_PATH',
    'LOG_LEVEL',
  ],
  orchestrator: [
    'LLM_API_KEY',
    'LLM_BASE_URL',
    'LLM_MODEL',
    'REDIS_URL',
    'ORCHESTRATOR_PORT',
    'LOG_LEVEL',
  ],
  'tts-controller': [
    'ELEVENLABS_API_KEY',
    'ELEVENLABS_VOICE_ID',
    'ELEVENLABS_MODEL_ID',
    'REDIS_URL',
    'TTS_CONTROLLER_PORT',
    'LOG_LEVEL',
  ],
  'metrics-service': [
    'REDIS_URL',
    'METRICS_PORT',
    'LOG_LEVEL',
  ],
  frontend: [
    'VITE_AUDIO_GATEWAY_URL',
    'VITE_ORCHESTRATOR_URL',
    'VITE_METRICS_URL',
  ],
};

// ─── Parser ───────────────────────────────────────────────────────────────────

function parseEnvFile(filePath) {
  if (!existsSync(filePath)) return null;
  const content = readFileSync(filePath, 'utf8');
  const vars = {};
  for (const line of content.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const value = trimmed.slice(eqIdx + 1).trim();
    vars[key] = value;
  }
  return vars;
}

function isPlaceholder(value) {
  if (!value) return true;
  const placeholders = ['sk_...', '...', 'your-key-here', 'change-me', 'TODO'];
  return placeholders.some(p => value === p || value.endsWith(p));
}

// ─── Main ─────────────────────────────────────────────────────────────────────

let totalErrors = 0;
let totalWarnings = 0;
const results = [];

for (const [pkg, required] of Object.entries(REQUIRED)) {
  const envPath = join(ROOT, 'packages', pkg, '.env');
  const vars = parseEnvFile(envPath);

  const missing = [];
  const placeholder = [];

  if (!vars) {
    missing.push('(no .env file found — copy from root .env.example)');
  } else {
    for (const key of required) {
      if (!(key in vars)) {
        missing.push(key);
      } else if (isPlaceholder(vars[key])) {
        placeholder.push(key);
      }
    }
  }

  totalErrors += missing.length;
  totalWarnings += placeholder.length;

  results.push({ pkg, envPath, missing, placeholder });
}

// ─── Output ───────────────────────────────────────────────────────────────────

const GREEN  = '\x1b[32m';
const RED    = '\x1b[31m';
const YELLOW = '\x1b[33m';
const BOLD   = '\x1b[1m';
const RESET  = '\x1b[0m';
const DIM    = '\x1b[2m';

console.log('');
console.log(`${BOLD}elevenlabs-barge-in-engine — env check${RESET}`);
console.log(DIM + '─'.repeat(50) + RESET);

for (const { pkg, envPath, missing, placeholder } of results) {
  const ok = missing.length === 0 && placeholder.length === 0;
  const hasWarnings = missing.length === 0 && placeholder.length > 0;

  if (ok) {
    console.log(`  ${GREEN}✓${RESET}  ${BOLD}${pkg}${RESET}`);
  } else if (hasWarnings) {
    console.log(`  ${YELLOW}⚠${RESET}  ${BOLD}${pkg}${RESET} ${DIM}(${envPath})${RESET}`);
    for (const key of placeholder) {
      console.log(`     ${YELLOW}placeholder${RESET}  ${key}`);
    }
  } else {
    console.log(`  ${RED}✗${RESET}  ${BOLD}${pkg}${RESET} ${DIM}(${envPath})${RESET}`);
    for (const key of missing) {
      console.log(`     ${RED}missing${RESET}       ${key}`);
    }
    for (const key of placeholder) {
      console.log(`     ${YELLOW}placeholder${RESET}   ${key}`);
    }
  }
}

console.log(DIM + '─'.repeat(50) + RESET);

if (totalErrors === 0 && totalWarnings === 0) {
  console.log(`${GREEN}${BOLD}All environment variables present and set.${RESET}`);
  console.log('');
  process.exit(0);
} else if (totalErrors === 0) {
  console.log(`${YELLOW}${BOLD}${totalWarnings} variable(s) still have placeholder values.${RESET}`);
  console.log(`${DIM}Fill them in before running test:e2e or production.${RESET}`);
  console.log('');
  process.exit(0);
} else {
  console.log(`${RED}${BOLD}${totalErrors} missing variable(s). Fix before starting services.${RESET}`);
  console.log(`${DIM}Copy .env.example to each package directory and fill in values.${RESET}`);
  console.log('');
  process.exit(1);
}
