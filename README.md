# Cursor Claude Reviewer

An opt-in Cursor integration that sends completed working-tree changes to
Claude Code for read-only review. Each enabled Cursor conversation is mapped
to one resumable Claude Code session.

## Requirements

- Cursor with project hooks and custom slash commands enabled
- Node.js 18 or newer
- Claude Code installed, authenticated, and available as `claude` on `PATH`

## Install

Clone this repository, then copy its Cursor integration files into the project
you want to review:

```bash
cp -R .cursor /path/to/your-project/
cp scripts/cursor-claude-review.js /path/to/your-project/scripts/
```

If the destination already has `.cursor/hooks.json`, merge the two hook entries
instead of overwriting the existing file. Keep the command path relative to the
destination project root:

```json
{
  "version": 1,
  "hooks": {
    "beforeSubmitPrompt": [
      { "command": "node scripts/cursor-claude-review.js --mode control" }
    ],
    "stop": [
      { "command": "node scripts/cursor-claude-review.js --mode stop" }
    ]
  }
}
```

Copy the command definition as well:

```bash
mkdir -p /path/to/your-project/.cursor/commands
cp .cursor/commands/add-claude-reviewer.md \
  /path/to/your-project/.cursor/commands/
```

Restart or reload Cursor after changing hook configuration.

## Use

In the Cursor conversation you want reviewed:

```text
/add-claude-reviewer
```

Disable it for that conversation:

```text
/add-claude-reviewer --remove
```

Reviewer activation is disabled by default. State is keyed by project root and
Cursor `conversation_id` and stored under `~/.cache/cursor-claude-review/`.
Missing or invalid state is always treated as disabled.

The reviewer only returns a follow-up for actionable `critical` / `high`
findings. It stops when the diff is unchanged, the same finding repeats, or
three follow-ups have been issued. Claude Code is run with `Read` as the only
allowed tool.

## Test

```bash
npm test
```

## Security notes

- Do not enable `Bash`, `Edit`, or `Write` for the reviewer unless you have
  separately reviewed the trust model.
- Review input excludes common environment files and key material.
- The stop hook fails open and returns `{}` on malformed input or Claude Code
  failures so it does not block Cursor.
