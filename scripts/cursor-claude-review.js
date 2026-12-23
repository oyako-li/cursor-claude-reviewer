#!/usr/bin/env node
/**
 * @file Implements the opt-in Cursor-to-Claude Code review bridge. The control
 * mode binds slash-command activation to one Cursor conversation, while stop
 * mode forwards the latest Cursor response to the bound Claude conversation.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */

const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } = require('node:fs');
const os = require('node:os');
const { dirname, join, resolve } = require('node:path');

function homedir() {
  return process.env.CCAM_REVIEW_HOME || os.homedir();
}

const MAX_FOLLOWUPS = 20;
const MAX_NO_PROGRESS = 2;
const MAX_PROMPT_CONTEXT = 20_000;
const DEFAULT_REVIEW_TIMEOUT_MS = 180_000;
const REVIEW_TIMEOUT_MS = Number(process.env.CCAM_REVIEW_TIMEOUT_MS || DEFAULT_REVIEW_TIMEOUT_MS);
const MARKER = '__CCAM_CLAUDE_REVIEWER__';
const RELAY_STATUS_PREFIX = 'Claude Code Reviewer: 実行済み (';
let runtimeProjectRoot = '';

function hash(value) {
  return createHash('sha256').update(value).digest('hex');
}

function projectRoot() {
  return runtimeProjectRoot || process.env.CCAM_REVIEW_PROJECT_ROOT || process.cwd();
}

function logPath() {
  return join(homedir(), '.cache', 'cursor-claude-review', 'review.log');
}

function logEvent(event, details = {}) {
  try {
    mkdirSync(dirname(logPath()), { recursive: true, mode: 0o700 });
    appendFileSync(logPath(), `${JSON.stringify({ at: now(), event, ...details })}\n`, { mode: 0o600 });
  } catch {
    // Logging must never affect the Cursor hook contract.
  }
}

function stateFile(conversationId) {
  const root = projectRoot();
  return join(homedir(), '.cache', 'cursor-claude-review', hash(root).slice(0, 16), `${hash(conversationId)}.json`);
}

function stateDirectory() {
  return join(homedir(), '.cache', 'cursor-claude-review', hash(projectRoot()).slice(0, 16));
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function writeJsonAtomic(file, value) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  renameSync(temp, file);
}

function now() {
  return new Date().toISOString();
}

function output(value) {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

function inputFromStdin() {
  return JSON.parse(readFileSync(0, 'utf8'));
}

function conversationId(input) {
  return input.conversation_id || input.session_id || '';
}

function conversationDetails(id) {
  return {
    cursor_conversation_id: id || null,
    cursor_conversation_id_hash: id ? hash(id) : null,
  };
}

function isEnablePrompt(prompt) {
  return typeof prompt === 'string' && (prompt.includes(MARKER) || /(?:^|\n)\s*\/add-claude-reviewer(?:\s|$)/.test(prompt)) && !/\/add-claude-reviewer\s+--remove\b/.test(prompt);
}

function isRemovePrompt(prompt) {
  return typeof prompt === 'string' && (prompt.includes(MARKER) || /(?:^|\n)\s*\/add-claude-reviewer(?:\s|$)/.test(prompt)) && /\/add-claude-reviewer\s+--remove\b/.test(prompt);
}

function isReviewerFollowupPrompt(prompt) {
  return typeof prompt === 'string' && prompt.includes(RELAY_STATUS_PREFIX);
}

function sessionIdFromPrompt(prompt) {
  if (typeof prompt !== 'string') return '';
  const match = prompt.match(/\/add-claude-reviewer\s+--session\s+([A-Za-z0-9_-]+)/);
  return match ? match[1] : '';
}

function promptContext(prompt) {
  if (typeof prompt !== 'string') return '';
  return prompt
    .replace(MARKER, '')
    .replace(/(?:^|\n)\s*\/add-claude-reviewer(?:\s+--session\s+[A-Za-z0-9_-]+|\s+--remove)?\s*/g, '\n')
    .trim()
    .slice(-MAX_PROMPT_CONTEXT);
}

function findEnabledSessionOwner(sessionId, currentConversationId) {
  if (!sessionId || !existsSync(stateDirectory())) return null;
  for (const file of readdirSync(stateDirectory())) {
    if (!file.endsWith('.json')) continue;
    const state = readJson(join(stateDirectory(), file));
    if (
      state?.enabled === true &&
      state.claude_session_id === sessionId &&
      state.cursor_conversation_id_hash !== hash(currentConversationId)
    ) return state;
  }
  return null;
}

function setActivation(id, enabled, requestedSessionId = '', latestPrompt = '', resetProgress = false) {
  if (!id) return { ok: false, reason: 'missing_cursor_conversation_id' };
  const file = stateFile(id);
  const previous = readJson(file) || {};
  const claudeSessionId = requestedSessionId || previous.claude_session_id || '';
  const preserveProgress = enabled && claudeSessionId === previous.claude_session_id && !resetProgress;
  if (enabled) {
    const owner = findEnabledSessionOwner(claudeSessionId, id);
    if (owner) return { ok: false, reason: 'claude_session_already_bound', owner };
  }
  writeJsonAtomic(file, {
    schema_version: 1,
    project_root: projectRoot(),
    cursor_conversation_id: id,
    cursor_conversation_id_hash: hash(id),
    enabled,
    enabled_at: enabled ? previous.enabled_at || now() : previous.enabled_at || null,
    disabled_at: enabled ? null : now(),
    enabled_by: 'slash-command',
    claude_session_id: enabled ? claudeSessionId || null : previous.claude_session_id || null,
    last_cursor_prompt: enabled ? latestPrompt || previous.last_cursor_prompt || '' : previous.last_cursor_prompt || '',
    followup_count: preserveProgress ? previous.followup_count || 0 : 0,
    no_progress_count: preserveProgress ? previous.no_progress_count || 0 : 0,
    last_event_id: preserveProgress ? previous.last_event_id || null : null,
    last_cursor_output_hash: preserveProgress ? previous.last_cursor_output_hash || null : null,
    last_review_at: preserveProgress ? previous.last_review_at || null : null,
  });
  return { ok: true };
}

function activationFor(id) {
  if (!id) return null;
  const state = readJson(stateFile(id));
  if (state?.cursor_conversation_id && state.cursor_conversation_id !== id) return null;
  return state?.enabled === true ? state : null;
}

function withReviewLock(id, callback) {
  const lock = `${stateFile(id)}.lock`;
  try {
    mkdirSync(lock, { recursive: false, mode: 0o700 });
  } catch {
    try {
      if (Date.now() - statSync(lock).mtimeMs > REVIEW_TIMEOUT_MS * 2) rmSync(lock, { recursive: true, force: true });
      else return false;
      mkdirSync(lock, { recursive: false, mode: 0o700 });
    } catch {
      return false;
    }
  }
  try {
    callback();
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
  return true;
}

function projectSlug() {
  return projectRoot().replace(/^\//, '').replaceAll('/', '-');
}

function cursorProjectDirectory() {
  return join(homedir(), '.cursor', 'projects', projectSlug());
}

function cursorTranscriptPath(id) {
  return join(cursorProjectDirectory(), 'agent-transcripts', id, `${id}.jsonl`);
}

/** Host-native (Grok Build) sessions store turns in SQLite, not agent-transcripts JSONL. */
function hostSessionSqlitePath(id) {
  return join(homedir(), '.grok', 'agent-host-daemon', 'sessions', id, 'session.sqlite');
}

function grokTranscriptPath(id) {
  return join(homedir(), '.grok', 'agent-host-daemon', 'projects', projectSlug(), 'agent-transcripts', id, `${id}.jsonl`);
}

function textFromAssistantMessage(message) {
  if (!message || message.role !== 'assistant') return '';
  // Classic Cursor JSONL: { role, message: { content: [...] } }
  // Host-native blobs: { role, content: [...] }
  const content = Array.isArray(message.message?.content)
    ? message.message.content
    : Array.isArray(message.content)
      ? message.content
      : null;
  if (!content) return '';
  return content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

function latestCursorOutputFromJsonl(file) {
  if (!existsSync(file)) return '';
  let lines;
  try {
    lines = readFileSync(file, 'utf8').trim().split('\n').reverse();
  } catch {
    return '';
  }
  for (const line of lines) {
    try {
      const text = textFromAssistantMessage(JSON.parse(line));
      if (text) return text.slice(-MAX_PROMPT_CONTEXT);
    } catch {
      // Ignore incomplete transcript lines written while Cursor is finishing.
    }
  }
  return '';
}

function openHostSessionDb(file) {
  try {
    const { DatabaseSync } = require('node:sqlite');
    return new DatabaseSync(file, { readOnly: true });
  } catch (error) {
    logEvent('host_session_sqlite_unavailable', { error: error.message, file });
    return null;
  }
}

function latestCursorOutputFromHostSession(id) {
  const file = hostSessionSqlitePath(id);
  if (!existsSync(file)) return '';
  const db = openHostSessionDb(file);
  if (!db) return '';
  try {
    // Prefer the newest row that already has visible assistant text. Mid-turn
    // tool-only assistant blobs are skipped because they have no text parts.
    const rows = db.prepare(
      "SELECT rowid, value FROM cursorDiskKV WHERE CAST(value AS TEXT) LIKE '{\"role\":\"assistant\"%' ORDER BY rowid DESC",
    ).all();
    for (const row of rows) {
      try {
        const raw = typeof row.value === 'string' ? row.value : Buffer.from(row.value).toString('utf8');
        const text = textFromAssistantMessage(JSON.parse(raw));
        if (text) return text.slice(-MAX_PROMPT_CONTEXT);
      } catch {
        // Skip malformed or binary blobs.
      }
    }
    return '';
  } catch (error) {
    logEvent('host_session_read_failed', { ...conversationDetails(id), error: error.message, file });
    return '';
  } finally {
    try { db.close(); } catch { /* ignore */ }
  }
}

function latestCursorOutput(id) {
  if (!id) return '';
  return (
    latestCursorOutputFromJsonl(cursorTranscriptPath(id))
    || latestCursorOutputFromJsonl(grokTranscriptPath(id))
    || latestCursorOutputFromHostSession(id)
  );
}

function reviewAllowedTools() {
  return [
    'Read', 'Glob', 'Grep',
    'Bash(npm test *)', 'Bash(npm run test *)', 'Bash(node --test *)',
    'Bash(pytest *)', 'Bash(python -m pytest *)', 'Bash(go test *)',
    'Bash(cargo test *)', 'Bash(make test *)',
    'Bash(.venv/bin/python -m pytest *)',
    'Bash(git show *)', 'Bash(git status *)', 'Bash(git diff *)', 'Bash(git log *)',
  ];
}

function reviewPrompt() {
  return [
    '以下はCursorが直前に生成した返答を、そのまま手動で貼り付けたものです。',
    'この内容を受けて、いつものClaude Codeの会話として返答してください。',
    '対象ファイルを確認するときは Glob、Grep、Read を使ってください。',
    '変更内容に関係するテストがある場合は、用意されているテストコマンドを実行してください。Pythonプロジェクトでは .venv/bin/python -m pytest tests -q を優先してください。',
    '読み取り専用の確認は git status、git diff、git show、git log を、1回に1コマンドだけ実行してください。パイプ、&&、cd、head は付けないでください。',
    'テストと読み取り専用確認以外のBash、ファイル編集、削除はしないでください。',
    'Cursorに戻す返答だけを出力し、レビュー用のJSON、メタ説明、定型の前置きは付けないでください。',
  ].join(' ');
}

function interpretClaudeSpawn(spawnResult) {
  const stdout = String(spawnResult?.stdout || '');
  const stderr = String(spawnResult?.stderr || '').trim().slice(-4_000);
  const stdoutTail = stdout.trim().slice(-4_000);
  const failed = Boolean(spawnResult?.error) || spawnResult?.status !== 0;
  let parsed = null;
  if (stdout.trim()) {
    try {
      parsed = JSON.parse(stdout);
    } catch {
      parsed = null;
    }
  }
  const resultText = parsed && typeof parsed.result === 'string' ? parsed.result : '';
  if (resultText) {
    return {
      result: resultText,
      session_id: parsed.session_id,
      error: failed ? (spawnResult.error?.message || `exit ${spawnResult.status}`) : '',
      stderr,
      stdout: failed ? stdoutTail : '',
    };
  }
  if (failed) {
    return {
      result: '',
      error: spawnResult.error?.message || `exit ${spawnResult.status}`,
      stderr,
      stdout: stdoutTail,
    };
  }
  if (!parsed) {
    return { result: '', error: 'Claude Code returned invalid JSON.', stderr, stdout: stdoutTail };
  }
  return { result: '', session_id: parsed.session_id, error: '', stderr, stdout: '' };
}

function invokeClaude(cursorOutput, previousSessionId) {
  const args = ['-p', '--output-format', 'json', '--allowedTools', ...reviewAllowedTools(), '--permission-prompts', 'none', '--max-turns', '5'];
  if (previousSessionId) args.push('--resume', previousSessionId);
  args.push(reviewPrompt());
  const claudeBin = process.env.CLAUDE_BIN || readJson(join(homedir(), '.cache', 'cursor-claude-review', 'config.json'))?.claude_bin || 'claude';
  const result = spawnSync(claudeBin, args, {
    cwd: projectRoot(),
    input: cursorOutput,
    encoding: 'utf8',
    timeout: REVIEW_TIMEOUT_MS,
    maxBuffer: 10 * 1024 * 1024,
  });
  return { ...interpretClaudeSpawn(result), claudeBin };
}

function handleControl(input) {
  const id = conversationId(input);
  const prompt = input.prompt || '';
  if (isRemovePrompt(prompt)) {
    const result = setActivation(id, false);
    logEvent('disabled', { ...conversationDetails(id), project_root: projectRoot(), ok: result.ok });
  } else if (isEnablePrompt(prompt)) {
    const requestedSessionId = sessionIdFromPrompt(prompt);
    const result = setActivation(id, true, requestedSessionId, promptContext(prompt), true);
    if (result.ok) {
      logEvent('enabled', { ...conversationDetails(id), project_root: projectRoot(), has_session_id: Boolean(requestedSessionId) });
    } else {
      // Do not leave a stale enabled state behind after a rejected rebind.
      setActivation(id, false);
      logEvent('enable_rejected', {
        ...conversationDetails(id),
        reason: result.reason,
        owner_cursor_conversation_id_hash: result.owner?.cursor_conversation_id_hash || null,
        claude_session_id: requestedSessionId || null,
        project_root: projectRoot(),
      });
      output({ agent_message: 'Claude Code review: 有効化できません。同じClaude Codeセッションが別のCursorセッションで使用中です。別のClaudeセッションIDを指定してください。' });
      return;
    }
  }
  else {
    const previous = readJson(stateFile(id));
    if (previous?.enabled === true && promptContext(prompt)) {
      setActivation(id, true, previous.claude_session_id || '', promptContext(prompt), !isReviewerFollowupPrompt(prompt));
      logEvent('prompt_captured', { ...conversationDetails(id), project_root: projectRoot() });
    }
  }
  output({});
}

function handleStop(input) {
  const id = conversationId(input);
  const state = activationFor(id);
  if (!state || input.status !== 'completed') {
    logEvent('stop_skipped', { ...conversationDetails(id), reason: !state ? 'not_enabled' : 'status_not_completed', project_root: projectRoot() });
    return output({});
  }

  let responsePayload = {};
  const acquired = withReviewLock(id, () => {
    const cursorOutput = latestCursorOutput(id);
    if (!cursorOutput) {
      logEvent('stop_skipped', { ...conversationDetails(id), reason: 'no_cursor_output', project_root: projectRoot() });
      return;
    }
    const outputHash = hash(cursorOutput);
    if ((input.generation_id && state.last_event_id === input.generation_id) || state.last_cursor_output_hash === outputHash) return logEvent('stop_skipped', { ...conversationDetails(id), reason: 'duplicate_cursor_output_or_event', project_root: projectRoot() });
    if ((input.loop_count || 0) >= MAX_FOLLOWUPS || (state.followup_count || 0) >= MAX_FOLLOWUPS) return logEvent('stop_skipped', { ...conversationDetails(id), reason: 'followup_limit', project_root: projectRoot() });
    if ((state.no_progress_count || 0) >= MAX_NO_PROGRESS) return logEvent('stop_skipped', { ...conversationDetails(id), reason: 'no_progress_limit', project_root: projectRoot() });

    const response = invokeClaude(cursorOutput, state.claude_session_id);
    if (response.error) {
      logEvent('claude_failed', {
        ...conversationDetails(id),
        error: response.error,
        stderr: response.stderr || null,
        stdout: response.stdout || null,
        relayed: Boolean(response.result),
        claude_bin: response.claudeBin,
        project_root: projectRoot(),
      });
      if (!response.result) {
        responsePayload = { agent_message: `Claude Code Reviewer: 起動失敗 (${response.error})` };
        return;
      }
    }
    const next = {
      ...state,
      last_event_id: input.generation_id || input.event_id || null,
      last_cursor_output_hash: outputHash,
      last_review_at: now(),
      claude_session_id: response.session_id || state.claude_session_id || null,
    };
    next.followup_count = (state.followup_count || 0) + 1;
    writeJsonAtomic(stateFile(id), next);
    logEvent('review_completed', { ...conversationDetails(id), claude_session_id: next.claude_session_id, cursor_output_chars: cursorOutput.length, claude_response_chars: (response.result || '').length, project_root: projectRoot() });
    const relayStatus = `Claude Code Reviewer: 実行済み (${next.followup_count}/${MAX_FOLLOWUPS})`;
    responsePayload = {
      agent_message: relayStatus,
      followup_message: `${relayStatus}\n\n${String(response.result || '').slice(0, 20_000)}`,
    };
  });
  output(acquired ? responsePayload : {});
}

module.exports = {
  DEFAULT_REVIEW_TIMEOUT_MS,
  interpretClaudeSpawn,
  isEnablePrompt,
  isRemovePrompt,
  latestCursorOutput,
  latestCursorOutputFromHostSession,
  latestCursorOutputFromJsonl,
  promptContext,
  reviewAllowedTools,
  reviewPrompt,
  sessionIdFromPrompt,
  textFromAssistantMessage,
  hostSessionSqlitePath,
};

if (require.main === module) {
  try {
    const mode = process.argv[process.argv.indexOf('--mode') + 1];
    const input = inputFromStdin();
    if (Array.isArray(input.workspace_roots) && input.workspace_roots[0]) runtimeProjectRoot = resolve(input.workspace_roots[0]);
    logEvent('hook_received', {
      hook_event_name: input.hook_event_name || null,
      status: input.status || null,
      mode,
      project_root: projectRoot(),
    });
    if (mode === 'control') handleControl(input);
    else if (mode === 'stop') handleStop(input);
    else output({});
  } catch (error) {
    process.stderr.write(`cursor-claude-review: ${error.message}\n`);
    output({});
  }
}
