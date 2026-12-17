/**
 * @file Tests the opt-in command parsing and structured review guards used by
 * the Cursor-to-Claude Code review bridge.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { isEnablePrompt, isRemovePrompt, parseReview, sessionIdFromPrompt } = require('./cursor-claude-review.js');

test('enables only the exact reviewer command marker', () => {
  assert.equal(isEnablePrompt('__CCAM_CLAUDE_REVIEWER__ /add-claude-reviewer'), true);
  assert.equal(isEnablePrompt('__CCAM_CLAUDE_REVIEWER__ /add-claude-reviewer --remove'), false);
  assert.equal(isEnablePrompt('/add-claude-reviewer'), false);
});

test('recognizes remove without enabling the session', () => {
  assert.equal(isRemovePrompt('__CCAM_CLAUDE_REVIEWER__ /add-claude-reviewer --remove'), true);
  assert.equal(isRemovePrompt('__CCAM_CLAUDE_REVIEWER__ /add-claude-reviewer'), false);
});

test('extracts an existing Claude Code session id', () => {
  assert.equal(sessionIdFromPrompt('__CCAM_CLAUDE_REVIEWER__ /add-claude-reviewer --session abc-123_X'), 'abc-123_X');
  assert.equal(sessionIdFromPrompt('__CCAM_CLAUDE_REVIEWER__ /add-claude-reviewer'), '');
});

test('accepts only structured review verdicts', () => {
  assert.equal(parseReview({ result: '{"verdict":"pass","findings":[]}' }).verdict, 'pass');
  assert.equal(parseReview({ result: 'LGTM' }).verdict, 'error');
  assert.equal(parseReview({ result: '{"verdict":"needs_changes","findings":[]}' }).verdict, 'needs_changes');
});
