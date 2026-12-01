import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mask, record, list, handle, wordsFile, HEADER } from '../hooks/verbatim.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOOK = path.join(ROOT, 'hooks', 'verbatim.mjs');

function tmpProject() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'verbatim-'));
}
const say = (file, prompt, env = {}) => record(file, { prompt, session_id: 's1' }, env);

test('masks keys, tokens and passwords before writing', () => {
  const s = mask('key sk-abcdefghijklmnopqrstuv and ghp_abcdefghijklmnopqrstuvwxyz12 password: hunter2 пароль=123');
  assert.doesNotMatch(s, /sk-abcdef|ghp_abcdef|hunter2|=123/);
  assert.match(s, /password: \[hidden\]/);
});

test('records the words as typed and keeps the folder out of git', () => {
  const dir = tmpProject();
  const file = wordsFile(dir);
  assert.equal(say(file, 'Logs go to stderr. Never to stdout.'), true);
  const line = JSON.parse(fs.readFileSync(file, 'utf8').trim());
  assert.equal(line.text, 'Logs go to stderr. Never to stdout.');
  assert.equal(line.session_id, 's1');
  assert.match(fs.readFileSync(path.join(dir, '.verbatim', '.gitignore'), 'utf8'), /^\*$/m);
});

test('skips empty prompts and bare slash commands, keeps commands with words', () => {
  const file = wordsFile(tmpProject());
  assert.equal(say(file, '   '), false);
  assert.equal(say(file, '/compact'), false);
  assert.equal(say(file, '/plugin:cmd '), false);
  assert.equal(say(file, '/review keep the public API as is'), true);
});

test('list: newest first, verbatim, duplicates once, auto answers hidden', () => {
  const file = wordsFile(tmpProject());
  say(file, 'Tabs, not spaces. Even if I later say "just reformat it".');
  say(file, 'Do it yourself.', { VERBATIM_SKIP: '1' });
  say(file, 'Do not rename public functions.');
  say(file, 'Tabs, not spaces. Even if I later say "just reformat it".');
  const out = list(file).split('\n');
  assert.equal(out[0], HEADER);
  assert.equal(out.length, 3);
  assert.match(out[1], /«Tabs, not spaces\. Even if I later say "just reformat it"\.»$/);
  assert.match(out[2], /«Do not rename public functions\.»$/);
  assert.doesNotMatch(out.join('\n'), /Do it yourself/);
});

test('list respects entry, size and per-entry limits', () => {
  const file = wordsFile(tmpProject());
  for (let i = 1; i <= 10; i++) say(file, `rule ${i} ` + 'x'.repeat(50));
  process.env.VERBATIM_MAX_ENTRIES = '3';
  try {
    const out = list(file).split('\n');
    assert.equal(out.length, 4);
    assert.match(out[1], /rule 10 /);
  } finally {
    delete process.env.VERBATIM_MAX_ENTRIES;
  }
  process.env.VERBATIM_MAX_ENTRY_CHARS = '10';
  try {
    assert.match(list(file).split('\n')[1], /«rule 10 xx…»$/);
  } finally {
    delete process.env.VERBATIM_MAX_ENTRY_CHARS;
  }
  process.env.VERBATIM_MAX_CHARS = '150';
  try {
    assert.equal(list(file).split('\n').length, 3);
  } finally {
    delete process.env.VERBATIM_MAX_CHARS;
  }
});

test('list survives a broken line and a missing file', () => {
  const file = wordsFile(tmpProject());
  assert.equal(list(file), '');
  say(file, 'first');
  fs.appendFileSync(file, '{broken\n');
  say(file, 'second');
  assert.equal(list(file).split('\n').length, 3);
});

test('handle: SessionStart returns additionalContext, UserPromptSubmit prints nothing', async () => {
  const dir = tmpProject();
  const env = { CLAUDE_PROJECT_DIR: dir };
  assert.equal(await handle({ hook_event_name: 'SessionStart', source: 'startup' }, env), '');
  assert.equal(await handle({ hook_event_name: 'UserPromptSubmit', prompt: 'Dates are ISO 8601, always UTC.' }, env), '');
  const out = JSON.parse(await handle({ hook_event_name: 'SessionStart', source: 'compact' }, env));
  assert.equal(out.hookSpecificOutput.hookEventName, 'SessionStart');
  assert.match(out.hookSpecificOutput.additionalContext, /«Dates are ISO 8601, always UTC\.»/);
});

test('end to end through stdin, as Claude Code runs it; bad input exits 0', () => {
  const dir = tmpProject();
  const env = { ...process.env, CLAUDE_PROJECT_DIR: dir };
  const run = (input) => spawnSync(process.execPath, [HOOK], { input, env, encoding: 'utf8' });
  let r = run(JSON.stringify({ hook_event_name: 'UserPromptSubmit', prompt: 'Never edit the migrations folder.', session_id: 'x' }));
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
  r = run(JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup' }));
  assert.equal(r.status, 0);
  assert.match(JSON.parse(r.stdout).hookSpecificOutput.additionalContext, /Never edit the migrations folder\./);
  r = run('not json');
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
  r = spawnSync(process.execPath, [HOOK, '--list', dir], { encoding: 'utf8' });
  assert.match(r.stdout, /Never edit the migrations folder\./);
});

test('plugin files point at the hook', () => {
  const hooks = JSON.parse(fs.readFileSync(path.join(ROOT, 'hooks', 'hooks.json'), 'utf8')).hooks;
  for (const ev of ['UserPromptSubmit', 'SessionStart']) {
    assert.match(hooks[ev][0].hooks[0].command, /\$\{CLAUDE_PLUGIN_ROOT\}\/hooks\/verbatim\.mjs/);
  }
  const plugin = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude-plugin', 'plugin.json'), 'utf8'));
  const market = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude-plugin', 'marketplace.json'), 'utf8'));
  assert.equal(plugin.name, 'verbatim');
  assert.equal(market.plugins[0].name, plugin.name);
  assert.equal(market.plugins[0].source, './');
});
