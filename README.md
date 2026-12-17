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
git clone https://github.com/oyako-li/cursor-claude-reviewer.git
cd ./cursor-claude-reviewer
node scripts/install-global.js
```

インストーラーは slash command を `~/.cursor/commands/` に配置し、既存の設定を
上書きせずにレビュー用 hook を `~/.cursor/hooks.json` へ追加します。hook は
clone したスクリプトを絶対パスで参照するため、どのプロジェクトでも利用できます。
インストール後、Cursor を再起動するかウィンドウを再読み込みしてください。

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

レビューしたい Cursor の会話で、次を実行します。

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

レビュー結果で `critical` / `high` の対応可能な指摘がある場合だけ Cursor に
修正依頼を返します。差分が変わらない場合、同じ指摘が繰り返された場合、または
3回の差し戻しが完了した場合は停止します。Claude Code に許可するツールは
`Read` のみです。

## テスト

```bash
npm test
```

## セキュリティに関する注意

- レビューの信頼モデルを確認しない限り、`Bash`、`Edit`、`Write` は許可しないでください。
- レビュー入力から、一般的な環境変数ファイルや秘密鍵を除外します。
- 不正な入力や Claude Code の失敗時は `{}` を返して安全に終了し、Cursor の処理を妨げません。
