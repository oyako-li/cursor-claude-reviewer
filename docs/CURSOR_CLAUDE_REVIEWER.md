# Cursor → Claude Code Reviewer

This optional integration reviews Cursor-generated changes with Claude Code.
It is opt-in per Cursor conversation; ordinary Cursor sessions are no-ops.

## Enable and disable

In a Cursor Agent conversation, run:

```text
/add-claude-reviewer
```

To disable it for the current conversation:

```text
/add-claude-reviewer --remove
```

The activation state is keyed by the project root and Cursor `conversation_id`.
Missing or invalid state is always treated as disabled. State is stored under
`~/.cache/cursor-claude-review/` and is not committed to the project.

## Runtime behavior

- `beforeSubmitPrompt` records the opt-in command for the current conversation.
- `stop` exits immediately with `{}` unless that conversation is enabled.
- Enabled conversations review the current tracked diff and eligible untracked
  text files; environment files and key material are excluded.
- Claude Code runs with `Read` as the only allowed tool and returns structured
  JSON (`pass`, `needs_changes`, `blocked`, or `error`).
- A follow-up is returned only for actionable findings, and only up to three
  times. An unchanged diff or repeated finding stops the loop.
- `--remove` leaves a disabled tombstone so queued or duplicate events cannot
  reactivate the reviewer.

## Requirements

- Cursor hooks enabled for the project.
- `claude` available on `PATH` and authenticated.
- Cursor and Claude Code versions whose hook/print JSON contracts match the
  local project configuration.

The hook configuration is in `.cursor/hooks.json`; the command definition is in
`.cursor/commands/add-claude-reviewer.md`.
