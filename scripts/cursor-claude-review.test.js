/**
 * @file Tests the opt-in command parsing and structured review guards used by
 * the Cursor-to-Claude Code review bridge.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const {
  DEFAULT_REVIEW_TIMEOUT_MS,
  interpretClaudeSpawn,
  isEnablePrompt,
  isRemovePrompt,
  promptContext,
  reviewAllowedTools,
  reviewPrompt,
  sessionIdFromPrompt,
  textFromAssistantMessage,
  latestCursorOutputFromJsonl,
  latestCursorOutputFromHostSession,
  hostSessionSqlitePath,
} = require('./cursor-claude-review.js');

test('enables the reviewer command marker or a direct line command', () => {
  assert.equal(isEnablePrompt('__CCAM_CLAUDE_REVIEWER__ /add-claude-reviewer'), true);
  assert.equal(isEnablePrompt('__CCAM_CLAUDE_REVIEWER__ /add-claude-reviewer --remove'), false);
  assert.equal(isEnablePrompt('/add-claude-reviewer'), true);
});

test('recognizes remove without enabling the session', () => {
  assert.equal(isRemovePrompt('__CCAM_CLAUDE_REVIEWER__ /add-claude-reviewer --remove'), true);
  assert.equal(isRemovePrompt('__CCAM_CLAUDE_REVIEWER__ /add-claude-reviewer'), false);
});

test('extracts an existing Claude Code session id', () => {
  assert.equal(sessionIdFromPrompt('__CCAM_CLAUDE_REVIEWER__ /add-claude-reviewer --session abc-123_X'), 'abc-123_X');
  assert.equal(sessionIdFromPrompt('__CCAM_CLAUDE_REVIEWER__ /add-claude-reviewer'), '');
});

test('detects a command at the start of a line and preserves the surrounding context', () => {
  const prompt = 'Current review context.\n/add-claude-reviewer --session abc-123_X';
  assert.equal(isEnablePrompt(prompt), true);
  assert.equal(promptContext(prompt), 'Current review context.');
});

test('extracts text from classic and host-native assistant shapes', () => {
  assert.equal(
    textFromAssistantMessage({
      role: 'assistant',
      message: { content: [{ type: 'text', text: 'classic' }, { type: 'tool_use', name: 'Read' }] },
    }),
    'classic',
  );
  assert.equal(
    textFromAssistantMessage({
      role: 'assistant',
      content: [{ type: 'reasoning', text: '' }, { type: 'text', text: 'host native' }],
    }),
    'host native',
  );
  assert.equal(textFromAssistantMessage({ role: 'assistant', content: [{ type: 'tool-call', name: 'Shell' }] }), '');
});

test('reads the newest assistant text from a classic JSONL transcript', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ccam-jsonl-'));
  try {
    const file = join(dir, 'chat.jsonl');
    writeFileSync(
      file,
      [
        JSON.stringify({ role: 'assistant', message: { content: [{ type: 'text', text: 'older' }] } }),
        JSON.stringify({ role: 'user', message: { content: [{ type: 'text', text: 'ask' }] } }),
        JSON.stringify({ role: 'assistant', message: { content: [{ type: 'text', text: 'newest' }] } }),
      ].join('\n'),
    );
    assert.equal(latestCursorOutputFromJsonl(file), 'newest');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('reads the newest visible assistant text from a host-native session sqlite', () => {
  const { DatabaseSync } = require('node:sqlite');
  const home = mkdtempSync(join(tmpdir(), 'ccam-home-'));
  const previousHome = process.env.CCAM_REVIEW_HOME;
  process.env.CCAM_REVIEW_HOME = home;
  try {
    const file = hostSessionSqlitePath('temp-session');
    mkdirSync(join(file, '..'), { recursive: true });
    const db = new DatabaseSync(file);
    db.exec('CREATE TABLE cursorDiskKV (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB)');
    const insert = db.prepare('INSERT INTO cursorDiskKV (key, value) VALUES (?, ?)');
    insert.run(
      'agentKv:blob:old',
      JSON.stringify({ role: 'assistant', content: [{ type: 'text', text: 'older reply' }] }),
    );
    insert.run(
      'agentKv:blob:tools',
      JSON.stringify({ role: 'assistant', content: [{ type: 'tool-call', toolName: 'Shell' }] }),
    );
    insert.run(
      'agentKv:blob:new',
      JSON.stringify({ role: 'assistant', content: [{ type: 'text', text: 'newest reply' }] }),
    );
    db.close();
    assert.equal(latestCursorOutputFromHostSession('temp-session'), 'newest reply');
  } finally {
    if (previousHome === undefined) delete process.env.CCAM_REVIEW_HOME;
    else process.env.CCAM_REVIEW_HOME = previousHome;
    rmSync(home, { recursive: true, force: true });
  }
});

test('does not require a structured review verdict', () => {
  assert.equal(typeof require('./cursor-claude-review.js').latestCursorOutput, 'function');
});

test('asks for one git command at a time and allows git log', () => {
  const prompt = reviewPrompt();
  assert.match(prompt, /1回に1コマンド/);
  assert.match(prompt, /パイプ、&&、cd、head は付けない/);
  assert.ok(reviewAllowedTools().includes('Bash(git log *)'));
  assert.equal(DEFAULT_REVIEW_TIMEOUT_MS, 180_000);
});

test('keeps a review body when Claude exits non-zero', () => {
  const stdout = JSON.stringify({ result: 'レビュー本文', session_id: 'sess-1' });
  const kept = interpretClaudeSpawn({ status: 1, stdout, stderr: 'denied' });
  assert.equal(kept.result, 'レビュー本文');
  assert.equal(kept.session_id, 'sess-1');
  assert.equal(kept.error, 'exit 1');
  assert.match(kept.stdout, /レビュー本文/);
  assert.equal(kept.stderr, 'denied');
});

test('reports a non-zero exit with no body as a failed start', () => {
  const failed = interpretClaudeSpawn({ status: 1, stdout: 'not-json', stderr: '' });
  assert.equal(failed.result, '');
  assert.equal(failed.error, 'exit 1');
  assert.equal(failed.stdout, 'not-json');
});

test('accepts a zero exit with a review body', () => {
  const ok = interpretClaudeSpawn({
    status: 0,
    stdout: JSON.stringify({ result: 'ok', session_id: 'sess-2' }),
    stderr: '',
  });
  assert.equal(ok.result, 'ok');
  assert.equal(ok.error, '');
  assert.equal(ok.stdout, '');
});
