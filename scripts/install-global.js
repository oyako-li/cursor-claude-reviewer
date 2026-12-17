#!/usr/bin/env node
/**
 * @file Installs the reviewer command and absolute-path hooks into the user's
 * Cursor configuration without overwriting unrelated hook entries.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */

const { execFileSync } = require('node:child_process');
const { mkdirSync, readFileSync, renameSync, writeFileSync } = require('node:fs');
const { homedir } = require('node:os');
const { dirname, join, resolve } = require('node:path');

const repositoryRoot = resolve(__dirname, '..');
const cursorHome = process.env.CURSOR_CONFIG_DIR || join(homedir(), '.cursor');
const scriptPath = join(repositoryRoot, 'scripts', 'cursor-claude-review.js');
const commandSource = join(repositoryRoot, '.cursor', 'commands', 'add-claude-reviewer.md');
const hooksFile = join(cursorHome, 'hooks.json');
const commandFile = join(cursorHome, 'commands', 'add-claude-reviewer.md');
const configFile = join(homedir(), '.cache', 'cursor-claude-review', 'config.json');

function readHooks() {
  try {
    return JSON.parse(readFileSync(hooksFile, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return { version: 1, hooks: {} };
    throw new Error(`Cannot parse ${hooksFile}: ${error.message}`);
  }
}

function addHook(hooks, event, command) {
  const entries = Array.isArray(hooks[event]) ? hooks[event] : [];
  if (!entries.some((entry) => entry && entry.command === command)) entries.push({ command });
  hooks[event] = entries;
}

function writeJson(file, value) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  renameSync(temporary, file);
}

function findClaude() {
  if (process.env.CLAUDE_BIN) return process.env.CLAUDE_BIN;
  try {
    return execFileSync('sh', ['-lc', 'command -v claude'], { encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
}

const config = readHooks();
config.version ||= 1;
config.hooks ||= {};
addHook(config.hooks, 'beforeSubmitPrompt', `node ${scriptPath} --mode control`);
addHook(config.hooks, 'stop', `node ${scriptPath} --mode stop`);
mkdirSync(join(cursorHome, 'commands'), { recursive: true, mode: 0o700 });
writeFileSync(commandFile, readFileSync(commandSource), { mode: 0o600 });
writeJson(hooksFile, config);
const claudeBin = findClaude();
if (claudeBin) writeJson(configFile, { claude_bin: claudeBin, updated_at: new Date().toISOString() });
process.stdout.write(`Installed Cursor Claude Reviewer in ${cursorHome}\n`);
