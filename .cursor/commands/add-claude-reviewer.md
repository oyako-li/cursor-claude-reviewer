Enable or disable the Claude Code reviewer for this Cursor conversation.

This command is handled by the project's Cursor beforeSubmitPrompt hook. Keep
the marker below in the submitted prompt so the hook can associate the action
with the current conversation_id.

__CCAM_CLAUDE_REVIEWER__

Use the argument exactly as provided:

- `/add-claude-reviewer` enables the reviewer for this conversation.
- `/add-claude-reviewer --session <session_id>` enables the reviewer and reuses
  the specified existing Claude Code session.
- `/add-claude-reviewer --remove` disables it for this conversation.

Do not modify project files. Reply briefly with the resulting state.
