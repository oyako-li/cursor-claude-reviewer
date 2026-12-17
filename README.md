# Cursor Claude Reviewer

Cursor で生成した変更を Claude Code に読み取り専用でレビューさせる、
オプトイン方式の連携ツールです。有効化した Cursor の会話ごとに、
再利用可能な Claude Code セッションを1つ紐付けます。

## 必要なもの

- プロジェクトフックとカスタム slash command が使える Cursor
- Node.js 18 以上
- インストール・認証済みで、`PATH` 上から `claude` を実行できる Claude Code

## インストール

Cursor でレビューしたいプロジェクトのルートで、以下をそのまま実行します。
ユーザー共通の `~/.cursor` に設定されるため、パスを書き換える必要はありません。

```bash
git clone https://github.com/oyako-li/cursor-claude-reviewer.git ./cursor-claude-reviewer
cd ./cursor-claude-reviewer
node scripts/install-global.js
```

インストーラーは slash command を `~/.cursor/commands/` に配置し、既存の設定を
上書きせずにレビュー用 hook を `~/.cursor/hooks.json` へ追加します。hook は
clone したスクリプトを絶対パスで参照するため、どのプロジェクトでも利用できます。
インストール後、Cursor を再起動するかウィンドウを再読み込みしてください。

### 更新

すでにインストール済みの場合は、clone し直さず次を実行します。

```bash
git -C ./cursor-claude-reviewer pull --ff-only
node ./cursor-claude-reviewer/scripts/install-global.js
```

`install-global.js` は既存の hook を重複登録せず、更新後のスクリプトパスを再適用します。
リポジトリ本体は現在のディレクトリ配下に置かれ、`~/.cursor` は Cursor の設定保存先としてだけ使われます。

プロジェクト単位で設定したい場合は、このリポジトリのファイルを対象プロジェクトの
`.cursor/` にコピーし、hook を次のように設定します。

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

既存の `.cursor/hooks.json` がある場合は、ファイル全体を上書きせず、既存の
`hooks` オブジェクトへ上記の2項目を追加してください。

## 使い方

レビューしたい Cursor の会話で、次を実行します。コマンドは単独のメッセージとして
送るか、メッセージ内の行頭に書いてください。

```text
/add-claude-reviewer
```

その会話でレビューを無効にする場合は、次を実行します。

```text
/add-claude-reviewer --remove
```

既存の Claude Code セッションへレビューを送る場合は、セッション ID を指定します。
この場合、レビュー用の新しい Claude Code セッションは作成せず、指定したセッションを
`--resume` で再利用します。

```text
/add-claude-reviewer --session <claude-session-id>
```

レビュー機能はデフォルトで無効です。状態はプロジェクトルートと Cursor の
`conversation_id` ごとに管理され、`~/.cache/cursor-claude-review/` に保存されます。
状態が存在しない、または壊れている場合は、常に無効として扱います。

Cursor の1つの会話に対して、Claude Code セッションは1つだけ紐付けられます。
同じ Claude Code セッションを別の Cursor 会話で再利用しようとすると有効化を拒否します。
これにより、別のCursor会話のレビュー結果が混ざることを防ぎます。

hook の実行結果や Claude Code の起動エラーは、次のログで確認できます。

```bash
tail -n 50 ~/.cache/cursor-claude-review/review.log
```

`hook_received` が `mode: "stop"` として記録されていれば stop hook は発火しています。
`claude_failed` が記録されている場合は、その行の `error` と `claude_bin` を確認してください。
各ログには `cursor_conversation_id` と `claude_session_id` が記録されるため、両者の対応を
確認できます。`enable_rejected` がある場合は、同じ Claude Code セッションが別の Cursor
会話で使用中です。

この連携はレビュー結果を要約・分類しません。Cursorの直前の生成結果をCursorの履歴から
取り出し、その本文だけをClaude Codeへ渡します。Claude Codeの返答全文をそのまま
`followup_message` としてCursorへ返すため、手動で「Cursorの返答をClaudeへ貼る」→
「Claudeの返答をCursorへ貼る」操作に近い動作になります。`git diff` や変更ファイル一覧は
Claude Codeへ渡しません。Claude Codeには `Read`、`Glob`、`Grep` と、一般的なテスト実行
コマンド、`git show`・`git status`・`git diff` の読み取りだけを許可します。commit、push、
テスト以外のBash、ファイル編集、削除は許可しません。

なお、連携は `claude -p --resume` による非対話実行です。Claude Code の既存画面へ
キーボード入力する仕組みではないため、右側で開いているインタラクティブ画面に応答を
リアルタイム表示することはできません。ただし、指定したClaudeセッションの履歴には
同じセッションの続きとして記録され、返答全文はCursorへ戻ります。

## 停止条件

次の場合、hook は Claude Code を起動せず `{}` を返して終了します。

- セッションで `/add-claude-reviewer` を実行していない
- `/add-claude-reviewer --remove` で無効化されている
- Cursor の状態が `completed` ではない
- Cursorの生成結果を履歴から取得できない
- 同じイベント、または同じCursor出力をすでに送信済み
- 同じセッションでレビューが処理中
- Cursor のループ回数または差し戻し回数が上限に達している
- 同じ自動往復のチェーンで差し戻しが20回に達した

Claude Codeの返答が空の場合や、Claude Codeの起動に失敗した場合もCursorへ返さず停止します。
同じ出力を重複送信しないため、Cursorの生成結果のハッシュを状態に保存します。
レビューを実行した場合は、Cursorに `Claude Code Reviewer: 実行済み (N/20)` を表示します。
ユーザーが新しいCursorの入力を始めると、自動往復の回数はリセットされます。

そのため、レビューを有効化していない通常の Cursor セッションには、Claude Code の
起動も自動修正の差し戻しも発生しません。

## テスト

```bash
npm test
```

## セキュリティに関する注意

- レビューの信頼モデルを確認しない限り、`Bash`、`Edit`、`Write` は許可しないでください。
- レビュー入力から、一般的な環境変数ファイルや秘密鍵を除外します。
- 不正な入力や Claude Code の失敗時は `{}` を返して安全に終了し、Cursor の処理を妨げません。
