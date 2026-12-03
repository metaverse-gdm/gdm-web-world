# GDM World の mistvault 公開依存への切り替え条件

調査基準は GDM World の `develop` のコミット `6d2cc2f`。依存は Git リビジョンで固定されており、ロックは `0.1.0` の `4c2e31a` を指す。このコミットには GDM World が必要とする `createScopeVault`、`ScopeVault`、`ScopeVaultPanel` の公開 export がないため、現行ロックのまま同梱へのエイリアスを削除すると切り替えられない。固定コミットの完全な識別子はロックファイルを参照。 [依存宣言](../package.json)、[ロックファイル](../package-lock.json)、[同梱版の説明](../vendor/mistvault/README.md)

## 呼び出し元と解決先

| import | GDM World が使う API・型・スタイル | 現在の解決先 |
| --- | --- | --- |
| `@tik-choco/mistvault` | `createScopeVault` にアプリ ID、カタログスコープ ID、ブラウザー DID、`VaultAdapter<VaultCatalogSnapshot>`、transport、書き込み担当判定、自動モードの初期設定を渡す。戻り値の `ScopeVault` を通して設定の監視・受信、保存・復元、破棄を行う。アプリ側で管理者による `configure`、`materializeDefault` と署名済み設定の受信を制御する。 [controllers.ts](../src/lib/vault/controllers.ts)、[runtime.ts](../src/lib/runtime.ts) | Vite と TypeScript が [同梱の `index.ts`](../vendor/mistvault/src/index.ts) を解決 |
| `@tik-choco/mistvault` | `createMistVaultTransport` は `createNode`、`storageAdd`、`storageGet` を受け取る。`MistNodeLike` の実装は `joinRoomAsync` とルーム単位のイベント・送信を備え、ブラウザーの共有 `MistNode` を借りる。アダプターは `snapshot`、`parse`、`merge`、`apply`、`subscribe` を実装する。 [mistClient.ts](../src/lib/mistClient.ts)、[catalogAdapter.ts](../src/lib/vault/catalogAdapter.ts)、[同梱の transport](../vendor/mistvault/src/transport.ts) | 同じルートエイリアス |
| `@tik-choco/mistvault/preact`、`@tik-choco/mistvault` | 高度な設定で `<ScopeVaultPanel vault={runtime.scopeVault} locale={...} />` を描画。ルートの `VaultLocale` 型を使い `ja`、`en`、`zh-CN` を渡す。 [Settings.tsx](../src/components/Settings.tsx) | Vite と TypeScript が [同梱の `preact/index.ts`](../vendor/mistvault/src/preact/index.ts) とルートを解決 |
| `@tik-choco/mistvault/ui.css` | `main.tsx` がテーマトークンの後、アプリ CSS の前に読み込む。テーマは `--mv-*` を上書きし、アプリ CSS は `.mv-panel` 配下を調整する。非管理者には `.vault-section[data-configurable="false"] .mv-panel > .mv-stack:has(> label > select)` でモード・ルームの編集欄を隠す。 [main.tsx](../src/main.tsx)、[tokens.css](../src/styles/tokens.css)、[app.css](../src/styles/app.css) | Vite が [同梱の `preact/ui.css`](../vendor/mistvault/src/preact/ui.css) を解決 |

Vite の `resolve.alias` は完全一致で3件を同梱版へ解決する。TypeScript の `paths` はルートと `/preact` の2件を同梱版へ解決し、CSS の副作用 import は `vite/client` の `*.css` 宣言で扱う。Vite の resolver と `tsc --traceResolution` で表の解決先を確認した。Vitest も同じ Vite 設定を使う。Vault 設定テストは `deriveAutoRoom`、`generateVaultCode`、`saveSettings` も import し、アプリのテストはパネルをモックする。 [Vite 設定](../vite.config.ts)、[TypeScript 設定](../tsconfig.app.json)、[Vitest 設定](../vitest.config.ts)、[Vault 設定テスト](../src/lib/vault/controllers.test.ts)、[アプリのテスト](../src/app.test.tsx)

## 固定リビジョンと公開候補の差分

ロックファイルが指す mistvault の上流リポジトリのローカルコピーで、固定コミットを参照できた。以下のコミットの `src/` と `LICENSE` を `git ls-tree` と `git show` で取り出し、同梱ファイルとバイト単位で照合した。

| 上流のコミット | 確認した差分 |
| --- | --- |
| `4c2e31a`（現行ロック） | `createMistVaultTransport`、`MistNodeLike`、`VaultAdapter`、`VaultLocale` と CSS サブパスは存在する。`VaultAdapter.parse` は引数1つで、同梱版には復元したスキーマを渡せる省略可能な第2引数と `legacySchemas` が加わる。`/preact` は `VaultPanel` と `useVault` を公開しており、`ScopeVaultPanel` が加わるのは後続。`src/preact/ui.css` は同梱版と一致する。インストール済み `0.1.0` の `dist` にもスコープ Vault の公開 export はない。 |
| `b791007`（スコープ Vault 追加） | 同梱の `src/` 全24ファイルと `LICENSE` が一致する。ルートに `createScopeVault`、`ScopeVault` など、`/preact` に `ScopeVaultPanel` が加わる。上流の `package.json` 上の版は `0.1.0` のままなので、版番号だけでは現行ロックと区別できない。 |
| `ed423f3` → `cd0c086`（`0.2.0`） | 同梱版との差分は `scopeVault.ts`、`session.ts`、`i18n.ts` の3ファイル。未設定の端末が高いリビジョンの初回設定を採用できるようになり、破棄時の最終保存、セッション再開と進行中の書き込み、パーツ回収の調停が変わる。ロケールの欠落キーは英語にフォールバックする。`0.2.0` のマニフェストは3つの import を公開し、Preact パネルと CSS のソースは同梱版と一致する。GDM World のアダプターは `parts` を設定していない。 |
| `30359d2`（`v0.3.0`） → `d7006d1`（`v0.3.1`） | ルートの export と transport は同梱版と一致。`/preact` の `ScopeVaultPanel` は同じ props を受け取る互換ラッパーになり、`<mistvault-scope-panel>` のライト DOM に `.mv-panel` を描画する。`/ui.css` は引き続き公開され、カスタム要素の表示規則と `--mist-*` のフォールバックが加わる。app CSS が使う `.mv-*` と `--mv-*` はソース上で確認できる。`v0.3.1` は `/testing` も追加する。 上流の参照先は `src/elements/ScopeVaultPanelElement.ts`、`src/elements/index.ts`、`package.json`。 |

`0.2.0` と `0.3.1` はソース上の切り替え候補。固定コミットと候補コミットのソースは確認済み。候補の npm 公開状態、配布 tarball の実体と出所は未確認で、確認にはレジストリへの接続か取得済みの配布物が必要。

## 切り替え時の差分と合否判定

1. **配布物と解決。** 公開版の正確なバージョンと対応コミットを特定する。配布物の `exports`、ルートと `/preact` の JS・型宣言、`/ui.css` の実ファイルと Preact の peer dependency を確認する。切り替え用の差分で `package.json` とロックを候補版に更新し、Vite の3件のエイリアスと `vaultSource`、TypeScript の mistvault 向け `paths` 2件を外す。クリーンな依存環境の `npm run typecheck`、`npm run build`、`npm test --if-present`、`npm run lint --if-present` がすべて成功し、型とビルドがパッケージの公開先を解決していることを確認する。スコープ API・型・パネルの import は候補のソース上で維持できる。以下の互換性にも合格したら同梱ディレクトリを削除できる。
2. **既存の署名済み履歴。** 同梱版で作った OPFS のカタログ履歴と localStorage のフォールバックをそれぞれ候補で読み込む。投稿・編集・削除、承認・取消し、旧プロフィール、および対応する共有プロフィールの復元を確認する。基準と署名集合、作品 ID、投稿者 DID、現在の権限、削除の効力が一致し、改変・不正署名は採用されないこと。復元中に受け取った有効な記録も保持する。共有プロフィールのエンベロープは適用時に mistseed で検証する。 [端末ミラー](../src/lib/mirror.ts)、[署名検証](../src/lib/wires.ts)、[カタログの評価](../src/lib/catalogStore.ts)、[アダプター回帰テスト](../src/lib/vault/catalogAdapter.test.ts)
3. **既存の Vault チェックポイント。** 同梱版が書いた暗号化チェックポイントから候補版でヘッドを取得し、検証・復号して履歴を復元する。試験内でアプリ ID、カタログスコープ、カタログ P2P ルーム、実効 escrow ルーム、信頼するルート DID を揃える。アダプターが定義する既存のチェックポイントスキーマと `{ v: 1, records }` の形式を保持し、古い署名付きオブジェクトのみのチェックポイントと共有プロフィール文字列を含むチェックポイントを確認する。候補版でテスト用の署名済み編集を加え、書き込み担当のブラウザーで保存する。同じスロットで `SEQ` が進み、再度空のプロファイルで元の履歴と追加の編集を復元できること。切り替え期間に同梱版を使う端末がある場合は、候補版の再保存分を同梱版でも読み戻し、既存形式で読める履歴を確認する。鍵・自動ルーム導出、ヘッド・通信プロトコル、ローカルのスコープキーのソースは同梱版と候補で一致する。実測では、保存中の書き込み担当交代と再接続後の保存・復元でも署名済みの編集が揃うことを確認する。 [アプリ設定](../src/config.ts)、[アダプター](../src/lib/vault/catalogAdapter.ts)、[スコープ Vault](../vendor/mistvault/src/scopeVault.ts)、[セッション](../vendor/mistvault/src/session.ts)、[escrow クライアント](../vendor/mistvault/src/core/client.ts)
4. **設定パネルと CSS。** 実ブラウザーで各ロケール、テーマ、状態表示、ルームのコピー、保存・復元操作を確認する。管理者はモード・ルームを設定でき、非管理者には編集欄が表示されず、非管理者からの設定変更も受理されないこと。`0.3.x` を選ぶ場合は、カスタム要素の登録、ライト DOM への描画、既存の `.mv-*` セレクターと `--mv-*` テーマの適用を確認する。[現行の署名済み設定のテスト](../src/lib/vault/controllers.test.ts) とモックされたアプリのテストだけでは、配布物の DOM と CSS の動作までは判定できない。

### ブラウザー WASM と mistl の実測

ブラウザーはロック済みの `@tik-choco/mistlib@0.7.3-beta.6` と `@tik-choco/mistlib-web@0.3.1-beta.5` を使う。次の両行で、同梱版による保存、候補版による既存チェックポイントの復元・再保存、新規プロファイルでの復元までを実行する。mistl の版とコミットはローカルタグを照合した。 [package-lock.json](../package-lock.json)、[mistClient.ts](../src/lib/mistClient.ts)

| mistl | 保存の合格条件 | 復元の合格条件 | 実測 |
| --- | --- | --- | --- |
| 安定版 `v0.3.0`（`ba20778`）（デーモンの mistlib `0.7.3`） | 実ブラウザーで WASM が初期化され、対象ルームでプロバイダーの ACK とスロットの `SEQ` を確認できる | 下記の隔離・設定引き継ぎ手順で、新規プロファイルが対象プロバイダーのチェックポイントから上記の履歴を復元できる | 未実施 |
| 開発版 `v0.4.0-beta.1`（`1a58ae8`）（デーモンの mistlib `0.8.0-beta.6`） | 同じ WASM 依存で対象ルームの ACK とスロットの `SEQ` を確認できる | 同じ隔離・設定引き継ぎ手順で、新規プロファイルが開発版のプロバイダーから上記の履歴を復元できる | 未実施 |

1. **シグナリングを隔離する。** 各試行でブラウザーと対象の mistl を同じ隔離ネットワークに置き、試験用の DID と状態ディレクトリを使う。リレー一覧の取得先は、それぞれの初期化コードを参照する。隔離環境のテスト設定で両者の一覧取得を試験専用の応答に向け、試験専用の Nostr リレーだけを返す。一覧を配信する試験用サービスは、ブラウザーの試験用オリジンからの取得を許可する。リレーは外部への中継なしで起動し、公開ネットワークへの通信を遮断する。接続記録で、ブラウザーと mistl の両方が試験専用リレーだけに接続し、カタログと escrow の参加ピアが試験用に限定されていることを確認する。試験専用リレー以外への接続、想定外のピア、対象 mistl 以外の escrow プロバイダーが観測された試行は無効とする。mistl 側の参照先は各版の `src/net/mod.rs` と `docs/configuration.md`。 [ブラウザーのシグナリング設定](../src/lib/mistSignaling.ts)、[カタログルームの設定](../src/config.ts)
2. **保存先を確認する。** 同梱版と候補版でアプリ ID、カタログスコープ、試験用のルート DID を揃え、自動モードと独自ルームの両方を試す。パネルの実効 escrow ルームを対象 mistl に登録し、`mistl escrow status-json` と `mistl escrow slots <room>` でプロバイダーの参加、保存先スロットと `SEQ` を確認する。独自ルームの場合は、保存側で採用された試験用ルート管理者の署名済み Vault 設定を、設定の保存実装を参照して試験環境内で取り出す。 [共有カタログ Vault の手順](../README.md#共有カタログ-vault)、[署名済み設定の保存と送受信](../src/lib/vault/controllers.ts)
3. **履歴が空の状態で設定を引き継いで復元する。** 履歴を持つピアを閉じ、スロットを保持したまま対象 mistl の escrow 提供を一時停止する。試験専用リレーを稼働させた状態で、OPFS と localStorage が空の新規ブラウザープロファイルを起動する。独自ルームでは、カタログ履歴と共有プロフィールを持たない試験用ピアから、保存側で採用された署名済み設定だけをフレームに符号化し、アプリが設定するカタログルームに送る。受信側で署名とルート管理者の権限が検証され、モード・リビジョン・実効 escrow ルームが保存時と一致すること、および設定受信後もカタログ履歴と共有プロフィールが空であることを確認する。自動モードでは同じ実効ルームが導出されることを確認する。試験用の送信ピアを閉じて対象 mistl の escrow 提供を再開し、復元側が保存時と同じ実効ルームに参加して、その mistl から対象のスロット・`SEQ` のチェックポイントを受け取ったことを確認する。期待する署名済み履歴が復元された場合に合格とする。候補版での再保存後も別の新規プロファイルで繰り返す。 [フレームの送受信](../src/lib/network.ts)、[署名と設定の採用条件](../src/lib/vault/controllers.ts)、[実効ルームの選択](../vendor/mistvault/src/session.ts)

試験環境内でブラウザー版、候補の版と配布物の整合性情報、WASM 依存、デーモンの `build-info`、各操作のプロバイダー・スロット・`SEQ` を照合する。公開する試験結果には、版、試験専用リレーとルームの一致確認、設定引き継ぎ直後の履歴と共有プロフィールの件数、各操作の合否を記録する。ピアやルームは試験内の別名で識別する。

## 判断が必要な事項

- ブラウザー WASM と安定版・開発版 mistl の保存・復元、設定パネルと CSS は未計測。GDM World 担当 DRI が、候補の配布物を取得し、試験専用リレーと公開通信の遮断を用意できた時点で実施枠を決める。両版で隔離、署名済み設定の引き継ぎ、保存時と同じスロット・`SEQ` からの復元、パネルの表示・操作を確認する。
- npm の公開状態と配布 tarball は未確認。GDM World 担当 DRI が、レジストリまたは取得済み配布物を参照できる時点で、版、対応コミット、公開 export、配布物の整合性を確認する。候補版のクリーン環境での検査と実測が両方通過した時点で切り替えを判断する。
