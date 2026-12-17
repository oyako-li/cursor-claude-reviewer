# Cursor Claude Reviewer

An opt-in Cursor integration that sends completed working-tree changes to
Claude Code for read-only review. Each enabled Cursor conversation is mapped
to one resumable Claude Code session.

## Requirements

- Cursor with project hooks and custom slash commands enabled
- Node.js 18 or newer
- Claude Code installed, authenticated, and available as `claude` on `PATH`

## Install

Run the following from the root of the project you want Cursor to review.
It installs the integration for your user account, so no path editing is
required:

```bash
REVIEWER_DIR="$HOME/.cursor-claude-reviewer"
if [ -d "$REVIEWER_DIR/.git" ]; then
  git -C "$REVIEWER_DIR" pull --ff-only
else
  git clone https://github.com/oyako-li/cursor-claude-reviewer.git "$REVIEWER_DIR"
fi
node "$REVIEWER_DIR/scripts/install-global.js"
```

The installer writes the slash command to `~/.cursor/commands/` and merges the
review hooks into `~/.cursor/hooks.json` without overwriting unrelated hooks.
The hook uses an absolute path to the cloned script, so it works in every
project. Restart or reload Cursor after installation.

If you prefer project-local configuration, copy the files from this repository
into the project's `.cursor/` directory and keep the relative commands below:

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
