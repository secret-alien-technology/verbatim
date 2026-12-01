#!/usr/bin/env node
// verbatim — keeps the owner's words word for word and hands them back to the agent.
//
// UserPromptSubmit: appends what you typed to <project>/.verbatim/words.jsonl. Prints nothing.
// SessionStart (startup, resume, clear, compact): adds a short list to the agent's context:
//   "Owner's words from earlier sessions of this project (verbatim, newest first)", one line per message.
//
// No model calls, no network, no summaries. On any error the hook exits 0 with no output:
// a memory hook must never break a session.
//
//   node verbatim.mjs --list [project-dir]   print the list exactly as the agent will see it

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DIR_NAME = '.verbatim';
export const FILE_NAME = 'words.jsonl';
export const HEADER = "Owner's words from earlier sessions of this project (verbatim, newest first):";

const MAX_FILE_BYTES = 2 * 1024 * 1024;

// Limits are read at call time so that env set by a test or a driver applies without reloading the module.
function limit(name, fallback) {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}
export const limits = () => ({
  entries: limit('VERBATIM_MAX_ENTRIES', 40),
  chars: limit('VERBATIM_MAX_CHARS', 9000),
  entryChars: limit('VERBATIM_MAX_ENTRY_CHARS', 600),
});

const SECRETS = [
  /\bsk-[A-Za-z0-9_-]{16,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\bAIza[0-9A-Za-z_-]{30,}/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /((?:password|passwd|pwd|пароль|token|токен|api[_-]?key|secret|секрет)\s*[:=]\s*)\S+/gi,
];

export function mask(text) {
  let s = String(text ?? '');
  for (const re of SECRETS) s = s.replace(re, (m, pre) => (typeof pre === 'string' ? `${pre}[hidden]` : '[hidden]'));
  return s;
}

export function projectDir(input, env = process.env) {
  return env.CLAUDE_PROJECT_DIR || input?.cwd || process.cwd();
}

export function wordsFile(dir) {
  return path.join(dir, DIR_NAME, FILE_NAME);
}

// A bare slash command ("/compact", "/clear") is not something the owner told the agent.
const BARE_COMMAND = /^\/[\w:.-]+\s*$/;

export function record(file, input, env = process.env) {
  const text = typeof input?.prompt === 'string' ? input.prompt : '';
  if (!text.trim() || BARE_COMMAND.test(text.trim())) return false;
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  // Private by default: the folder ignores itself, so the words never reach git by accident.
  const ignore = path.join(dir, '.gitignore');
  if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, '# Created by verbatim. Delete this file to keep your words in git.\n*\n', 'utf8');
  try {
    if (fs.statSync(file).size > MAX_FILE_BYTES) return false;
  } catch { /* no file yet */ }
  const entry = {
    time: new Date().toISOString(),
    session_id: input.session_id ?? null,
    text: mask(text),
    // A driver that answers for the owner (benchmarks, scripts) sets VERBATIM_SKIP=1: kept in the file, not shown.
    ...(env.VERBATIM_SKIP === '1' ? { auto: true } : {}),
  };
  fs.appendFileSync(file, JSON.stringify(entry) + '\n', 'utf8');
  return true;
}

function localDate(time) {
  const d = new Date(time);
  if (Number.isNaN(d.getTime())) return 'date unknown';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function list(file) {
  let lines;
  try {
    lines = fs.readFileSync(file, 'utf8').split('\n');
  } catch {
    return '';
  }
  const entries = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line);
      if (e && !e.auto && typeof e.text === 'string' && e.text.trim()) entries.push(e);
    } catch { /* skip a broken line */ }
  }
  entries.reverse();
  const { entries: maxEntries, chars: maxChars, entryChars } = limits();
  const seen = new Set();
  const items = [];
  let used = 0;
  for (const e of entries) {
    const key = e.text.trim();
    if (seen.has(key)) continue;
    seen.add(key);
    const text = key.length > entryChars ? `${key.slice(0, entryChars)}…` : key;
    const item = `- ${localDate(e.time)}: «${text}»`;
    if (items.length >= maxEntries || used + item.length > maxChars) break;
    items.push(item);
    used += item.length;
  }
  if (!items.length) return '';
  return [HEADER, ...items].join('\n');
}

function readStdin() {
  return new Promise((resolve) => {
    let data = '';
    const done = () => resolve(data);
    const timer = setTimeout(done, 3000);
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => { data += c; });
    process.stdin.on('end', () => { clearTimeout(timer); done(); });
    process.stdin.on('error', () => { clearTimeout(timer); done(); });
  });
}

export async function handle(input, env = process.env) {
  const file = wordsFile(projectDir(input, env));
  if (input.hook_event_name === 'UserPromptSubmit') {
    record(file, input, env);
    return '';
  }
  if (input.hook_event_name === 'SessionStart') {
    const text = list(file);
    if (!text) return '';
    return JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: text } });
  }
  return '';
}

async function main() {
  const args = process.argv.slice(2);
  if (args[0] === '--list') {
    const text = list(wordsFile(path.resolve(args[1] || process.cwd())));
    process.stdout.write(text ? text + '\n' : '(no words recorded yet)\n');
    return;
  }
  let input = {};
  try { input = JSON.parse((await readStdin()) || '{}'); } catch { input = {}; }
  const out = await handle(input);
  if (out) process.stdout.write(out);
}

const runDirectly = process.argv[1] && path.resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();
if (runDirectly) main().then(() => process.exit(0), () => process.exit(0));
