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
- The latest assistant text is read from Cursor's local transcript for that
  conversation. Classic Cursor stores JSONL under
  `~/.cursor/projects/<slug>/agent-transcripts/<id>/`. Host-native (Grok Build)
  sessions store turns in
  `~/.grok/agent-host-daemon/sessions/<id>/session.sqlite`; the hook reads the
  newest assistant blob that already has visible text. Git diff and changed-file
  lists are not sent.
- That text is sent to the bound Claude Code session with `--resume`, as if it
  had been pasted into the Claude conversation.
- Claude may inspect files with `Read`, `Glob`, and `Grep`, and may run common
  project test commands. Other shell commands and file mutations are denied.
- Claude's full natural-language response is returned to Cursor as one
  `followup_message`, as if it had been pasted back into Cursor.
- A duplicate Cursor output is not sent twice, and the automatic exchange stops
  after twenty follow-ups in the same automatic exchange chain to prevent an
  infinite loop. A new user prompt resets that counter.
- Each relay also emits a visible `Claude Code Reviewer: 実行済み (N/20)` status
  message in Cursor.
- `--remove` leaves a disabled tombstone so queued or duplicate events cannot
  reactivate the reviewer.

## Requirements

- Cursor hooks enabled for the project.
- `claude` available on `PATH` and authenticated.
- Cursor and Claude Code versions whose hook/print JSON contracts match the
  local project configuration.

The hook configuration is in `.cursor/hooks.json`; the command definition is in
`.cursor/commands/add-claude-reviewer.md`.
