# mistl と GDM World の互換性

GDM World の基準は `develop` のコミット [`6d2cc2f94e1ed30e32bf08effac7f7aeb82324a6`][gdm] です。比較対象の mistl タグとソースは以下のとおりです。

| mistl タグ | コミット | デーモン側の `mistlib-core` / `mistlib-native`（Cargo.lock） |
| --- | --- | --- |
| `v0.3.0` | [`ba20778c71f60b0351008b26de5ae991f7eb3ae5`][mistl-030] | [`0.7.3`][cargo-030] |
| `v0.4.0-beta.1` | [`1a58ae86ca3dd3ba6dfe06376e5305adaf371ed5`][mistl-040] | [`0.8.0-beta.6`][cargo-040] |

## GDM World の固定依存

`package.json` と `package-lock.json` では、ブラウザー側の `@tik-choco/mistlib` を `0.7.3-beta.6`、その版をピア依存に指定する `@tik-choco/mistlib-web` を `0.3.1-beta.5` に固定しています。提供ノードの mistl `v0.4.0-beta.1` は `0.8.0-beta.6` を使用します。この組み合わせでの接続とエスクロー復元は未計測です。

`0.8.0-beta.6` に対応する Web ラッパーは公開済みです。2026-12-12 に npm レジストリで照合した結果は次のとおりです。

| `@tik-choco/mistlib-web` | 公開日（UTC） | ピア依存の `@tik-choco/mistlib` |
| --- | --- | --- |
| `0.3.1-beta.5`（現在の固定版） | 2026-11-20 | `0.7.3-beta.6` |
| `0.3.1-beta.6` | 2026-11-30 | `0.8.0-beta.5` |
| `0.3.1-beta.7`（`beta` タグ） | 2026-12-04 | `0.8.0-beta.6` |

提供ノードと同じ `0.8.0-beta.6` に揃える候補は、`@tik-choco/mistlib` `0.8.0-beta.6` と `@tik-choco/mistlib-web` `0.3.1-beta.7` の組み合わせです。照合した時点で `@tik-choco/mistlib` の `beta` タグは `0.8.0-beta.7` を指していますが、`0.3.1-beta.7` のピア依存とは一致しません。

2026-12-12 の正午総点検では、`develop` `9e6bfa1` を使い捨ての環境に写し、ブラウザー側の2パッケージだけを候補の組み合わせに差し替えました。依存の解決、型検査を含むビルド、テスト 1129 件はすべて通りました。通信と復元はまだ確かめていません。

リポジトリの依存はまだ更新していません。候補の組み合わせで、ペアリングコードによる連携、保存、新規プロファイルからの復元を実ブラウザーで実測してから、更新するかを判断します。更新する場合は、2パッケージを両ファイルで完全一致のバージョンに固定し、下表の基準とバージョン、[ローカルリレーの資料](mistl-local-relay.md) の版を更新して、実測結果を記録します。 [package.json](../package.json)、[package-lock.json](../package-lock.json)

| パッケージ | [基準コミットの package-lock.json][gdm-lock] に記録された版 | 対象の処理 |
| --- | --- | --- |
| `@tik-choco/mistai` | `0.10.4`（`ad0bffb63f6766f0860ca6e8e739d38e21fbe8ce`） | DID ペアリング、委譲の検証・保存 |
| `@tik-choco/mistlib` | `0.7.3-beta.6` | ブラウザーの P2P・ストレージ実装 |
| `@tik-choco/mistlib-web` | `0.3.1-beta.5` | ブラウザーのルーム参加とストレージ API |
| `@tik-choco/mistseed` | `0.2.0`（現在は `0.3.1`） | 共有プロフィールの署名付きデータの検証・復元 |
| `@noble/curves` | `2.0.1`（依存する `@noble/hashes` も `2.0.1`） | カタログ記録と委譲の Ed25519 署名検証 |
| `@tik-choco/mistvault` | `0.1.0`（`4c2e31ad73e03fc9d302fe4a8a5008e7dc451707`） | 基準コミットではスコープ Vault を同梱コピーからエイリアスで解決していた。現在は npm の公開版 `0.4.1` を直接使い、同梱コピーとエイリアスはない。鍵・スロット・自動ルームの導出とチェックポイントの暗号化は同梱コピーと同じ実装 |

## CLI とブラウザーの照合

下表に示す CLI の定義と委譲 JSON の形式は両タグで共通です。`v0.4.0-beta.1` ではデーモン側の mistlib が変わり、`network.ice_quic` が既定で有効になっています。接続可否は各タグの既定設定で実測します。 [v0.3.0 の接続設定][net-030]、[v0.4.0-beta.1 の接続設定][net-040]、[v0.4.0-beta.1 の既定値][config-040]

| 操作 | 両タグの CLI | 前提条件 | 期待結果 | 根拠となるファイル | v0.3.0 実測 | v0.4.0-beta.1 実測 |
| --- | --- | --- | --- | --- | --- | --- |
| ペアリングコードで DID 連携 | `mistl key pair`（コードの既定待機 `5m`、委譲の既定 TTL `60d`） | mistl デーモンを起動し、`mistl network on` の後に `mistl network status` が `"state": "on"` を返すまで待つ。ブラウザーと mistl が互いを発見できるシグナリングに接続し、試験ブラウザーの Ed25519 `did:key` を用意 | コードから導出した一時ルームで、ブラウザーの leaf に対する署名付き委譲を受け取る。`pairDidDelegation` が `requestDelegation` を呼び、検証済みの委譲を保存する。設定に `mistl key did` と同じルート DID と有効期限が表示され、再読み込みしても維持される | CLI [v0.3.0][key-030]・[v0.4.0-beta.1][key-040]、再起動処理 [v0.3.0][network-restart-030]・[v0.4.0-beta.1][network-restart-040]、発行側 [v0.3.0][pair-030]・[v0.4.0-beta.1][pair-040]、[ペアリング UI](../src/components/MistlPairing.tsx)、[didPairing.ts][did-pairing]、[mistai の pairing.ts][mistai-pairing]、[mistSignaling.ts](../src/lib/mistSignaling.ts) | 未計測 | 未計測 |
| 委譲 JSON の取り込み | `mistl key delegate --leaf <did:key>`（既定 TTL `60d`） | mistl デーモンを起動。取り込み先プロファイルの **ブラウザー DID** を指定し、端末の時刻を合わせる。JSON の発行・貼り付けにはペアリング用ルームへの接続は不要 | 標準出力の `DelegationV1`（`v`, `root`, `leaf`, `iat`, `exp`, `sig`）を `importDidDelegation` が解析し、leaf・署名・有効期間を検証して保存する。設定のルート DID と期限が再読み込み後も維持され、別 leaf 用の JSON は拒否される | CLI [v0.3.0][key-030]・[v0.4.0-beta.1][key-040]、委譲形式 [v0.3.0][delegation-030]・[v0.4.0-beta.1][delegation-040]、[didPairing.ts][did-pairing]、[GDM World の再検証](../src/lib/delegation.ts)、[mistai の delegation.ts][mistai-delegation] | 未計測 | 未計測 |
| 共有カタログを Vault に保存 | `mistl escrow rooms add <room>` で登録。`mistl escrow status-json` と `mistl escrow slots <room>` で確認 | ルーム登録後にデーモンを再起動し、`mistl network status` が `"state": "on"` を返すことを確認。パネルに表示される **mistl ルーム** に escrow プロバイダーが参加済み。カタログ P2P に参加し、署名付き記録を持つ書き込み担当のブラウザーを使う | `createSharedVault` が `createCatalogAdapter` のスナップショットを escrow に送る。削除前の保存完了時の `SEQ` を控え、削除後に開始した保存の ACK 後に **保存しました** と表示され、同じスロットの `SEQ` が進むことを確認する | CLI [v0.3.0][escrow-cli-030]・[v0.4.0-beta.1][escrow-cli-040]、[escrow 設定 v0.3.0][escrow-doc-030]・[v0.4.0-beta.1][escrow-doc-040]、[runtime.ts][runtime]、[network.ts](../src/lib/network.ts)、[controllers.ts][controllers]、[catalogAdapter.ts][adapter]、[Vault セッション][session] | 未計測 | 未計測 |
| 新規ブラウザープロファイルで Vault から復元 | 保存したデーモンを稼働させ、`mistl escrow status-json` / `mistl escrow slots <room>` で対象ルームとスロットを確認。復元操作はブラウザーの **今すぐ復元** | 保存時と同じアプリ ID・スコープ・mistl ルーム・カタログ P2P ルーム（`GLOBAL_ROOM_ID`）を使う。対象の自動モードでは、同じスコープから同じ mistl ルームが導出される。ルート管理者の設定（`VITE_ROOT_ADMIN_DIDS` など）も保存時と揃え、承認を発行したルート DID を信頼する。新規プロファイルの OPFS と localStorage は空で、カタログ履歴を持つ既存ブラウザーはすべて終了 | プロバイダーからチェックポイントを取得し、Vault が検証・復号する。`createCatalogAdapter` が署名付き記録を検証・結合し、アプリが承認と削除を再評価する。**復元しました** と表示され、残した作品と投稿者の承認が戻る。削除済み作品は表示されず、対象作品の署名付き削除記録が復元後の `catalog.tombstones` に残り、保存時と同じ署名を持つ | CLI [v0.3.0][escrow-cli-030]・[v0.4.0-beta.1][escrow-cli-040]、[Vault パネル][mv-panel]、[escrow クライアント][mv-client]、[controllers.ts][controllers]、[catalogAdapter.ts][adapter]、[ルームとルート DID の設定](../src/config.ts)、[記録の検証](../src/lib/wires.ts)、[承認と削除の評価](../src/lib/catalogStore.ts)、[runtime.ts][runtime] | 未計測 | 未計測 |

既存の [DID 連携テスト](../src/components/MistlPairing.test.tsx) はペアリング先をモックし、JSON の検証にはテストの鍵を使います。[Vault 設定テスト](../src/lib/vault/controllers.test.ts) と [カタログアダプターのテスト](../src/lib/vault/catalogAdapter.test.ts) は、ルーム導出や署名付きスナップショットの適用を検証します。両タグの各操作に対応する実ブラウザーと実デーモンの証跡は確認できていないため、実測欄は未計測です。

### 試行の記録

| 日付 | GDM World | mistl | 結果 | 揃わなかった条件 |
| --- | --- | --- | --- | --- |
| 2026-12-12 | `develop` `d3a8589` | `v0.4.0-beta.1`（`build-info` の commit `1a58ae8`、mistlib `0.8.0-beta.6`） | 4 操作とも **未計測** | 試験機のサンドボックスで、隔離した `--state-dir` と `--instance` での `mistl daemon start` が `Permission denied (os error 13)` で失敗し、デーモンを起動できなかった。サンドボックスの制限は回避していない。関連する単体テスト（ペアリング、委譲、Vault、カタログ）80 件は通過 |
| 2026-12-12（正午総点検の報告） | `develop` `727f7c9`（CI 成功） | `v0.4.0-beta.1`（公開版、engine `0.8.0-beta.6`） | 4 操作とも **未計測**。外部ネットワークを無効にした隔離デーモンは起動できた。`mistl key delegate` で発行した JSON を、テスト用 DOM 上で GDM World の読み込み・保存処理に通し、2 件とも期待どおりだった。対象端末用の委譲は保存され、再取得できた。別端末用の委譲は拒否され、既存の連携は維持された | 実ブラウザーでの操作ではないため、JSON 取り込みも実測とはしていない。ペアリングコードによる連携と、Vault から空のプロファイルへの自動復元には実ブラウザーが必要 |

同じ日に、デーモンを使わない範囲は次の構成で確かめた。ルーム ID とスコープ ID を試験用に置き換えたビルドで、空の Chromium プロファイル 2 つ（Chromium 1255、headless）をローカルの模擬 Nostr リレーにつなぎ、外部への通信は遮断した。作品の投稿・編集・削除が他方のプロファイルに数秒以内に届き、投稿側を閉じたあとも、受け手のプロファイルは再読み込み後に作品を表示した。これは P2P の同期と端末内のキャッシュの確認で、Vault からの復元の証跡ではない。

### 公開サイトと本番ルームでの復元（2026-12-25）

公開サイト（`https://gdm.tik-choco.com/worlds/`、読み込まれたスクリプトは `index-COvy-vEq.js`）を空のブラウザープロファイルで開き、本番の mistl ルームに登録した 1 台の控えから作品と画像が戻るかを測った。

| 項目 | 内容 |
| --- | --- |
| 控えにした端末 | この計測の作業に使った端末 1 台。計測専用の状態ディレクトリとインスタンス名で mistl `v0.4.0-beta.3`（commit `45f04ef`、mistlib `0.8.0-beta.7`、公式リリース、SHA-256 照合済み）を起動した。**計測の間だけの登録で、計測後に停止した。常設の控えではない** |
| 登録 | `mistl escrow rooms add` の後に `mistl network on`。21:50:18 JST に登録 |
| 既存の控え | 登録した時点で、別の mistl が 1 台参加していた。管理者と設置場所は確認していない。この端末は止めていない |
| 複製 | 22 スロット、約 1.03 MB。参加の約 1 分後に 1 件目が届き、21:56:21 には全 22 スロットが `healthy 2/2`（計測用の控えと既存の控え） |
| ブラウザー | Chromium 1255（headless）。開始前の localStorage、IndexedDB、OPFS は空。作品一覧（`#/works`）を開き、復元の操作はしていない |

ほかの閲覧者と既存の控えもつながるため、「計測用の控えだけ」の回では、WebRTC の接続先が計測用の mistl のポートと一致しない通信を、アプリに渡す前にブラウザー側で捨てた。「対照」では全接続の通信を捨てた。

| 条件 | 投稿作品 | 作品の画像 | 所要（ページを開いてから） |
| --- | --- | --- | --- |
| 絞り込みなし（2 台の控えと、ほかの閲覧者に接続） | 10 件 | 10 枚 | 6.0 秒 |
| 計測用の控えだけ、1 回目 | 10 件 | 10 枚 | 5.5 秒 |
| 計測用の控えだけ、2 回目 | 10 件 | **9 枚**。残る 1 枚は 25 秒の観察中に表示されなかった | 4.8 秒（9 枚まで） |
| 計測用の控えだけ、3 回目 | 10 件 | 10 枚 | 6.0 秒 |
| 計測用の控えだけ、4 回目 | 10 件 | 10 枚 | 6.0 秒 |
| 対照（どこからも受け取らない） | 0 件 | 0 枚 | 25 秒待っても表示なし |

「絞り込みなし」「1 回目」「2 回目」「対照」は同時に、「3 回目」「4 回目」はその後に同時に動かした。画像 10 枚のうち、控えから届くものは 5 枚。残りの 5 枚は作品が指定した外部 URL の画像で、控えの確認には数えない。2 回目に出なかった 1 枚は控えから届く側の画像で、同じ画像がほかの 3 回では表示された。原因は特定していない。

次は **未計測**。

- **片方を止めたときの復元**。運営の判断で、今回は控えを 1 台とし、停止の確認をしない
- 控えとブラウザーが別々の回線にある場合。今回は同じ端末で動かした
- 常設の控えとしての長時間の稼働と、端末の再起動後の復帰
- 作品の詳細画面。開くと公開の閲覧統計に残るため、一覧だけで確かめた

計測した空のブラウザーは、復元後に書き込み担当となって控えに保存することがあった（`escrow_ack` を受信）。また、停止した計測用の控えは、既定の `dead_after_secs`（24 時間）が過ぎるまで配置先に数えられるので、残った控えでは `degraded` と表示されることがある。

#### 常設の控えにする手順

常時稼働させる端末で次を実行する。mistl の再起動を伴うので、その mistl で動かしているほかの機能が一時的に止まる。

```sh
mistl escrow rooms add tce-35c0b6d904b8ad3a51a0931f
mistl daemon restart
mistl network on
mistl escrow slots tce-35c0b6d904b8ad3a51a0931f
```

全スロットが `healthy` になるまで約 6 分かかった（22 スロットの場合）。端末の再起動後も動かすには `mistl autostart status` を確認する。

### mistvault `0.4.1` / mistseed `0.3.1` への更新確認（2026-12-12）

公開中の `44dde1c`（mistvault `0.3.1` / mistseed `0.2.0`）のビルドと、この2パッケージだけを更新したビルドを、同じオリジンで切り替えて headless Chromium で確かめた。ルーム、スコープ、管理者 DID は配信時に試験用の値へ置き換え、シグナリングは手元の模擬 Nostr リレー、保管先は `@tik-choco/mistvault/testing` の `MemoryProvider` を P2P につないだページを使った。外部への通信は遮断した。**実際の mistl デーモンとの保存・復元は未計測**で、上の表の実測欄は変わらない。

| 確認 | 結果 |
| --- | --- |
| 更新版で投稿し、投稿側をすべて閉じてから空のプロファイルで開く | 作品と画像を復元 |
| `b034f12` → `44dde1c` → 更新版の順に、同じプロファイルを開く | DID、作品、画像、HOME、下書きと画像、個人用保管庫のルームを維持 |
| 更新版が保存した内容を、`44dde1c` の空のプロファイルで開く | 作品と画像を復元 |
| 個人用保管庫のコードを別のプロファイルで読み込む | HOME と下書きを復元。HOME の追加と削除が互いに反映。`44dde1c` の端末も同じ保管庫を読める |
| 更新版を使ったプロファイルを `44dde1c` に戻す | 作品、画像、HOME、個人用保管庫が使える |

## 隔離環境での再現手順

### 公開後の QA 合格条件

- 保存済みで現在も公開対象の作品を事前に控え、サイトデータが空のブラウザープロファイルでワールド一覧を開く。履歴を配信できる既存のブラウザーを閉じた状態で、手動の復元操作をせずに、控えた作品が一覧に現れ、詳細を開けることを確認する。
- 復元で取得した記録の `seq` を控え、確認対象の作品を含む保存時点以上であることを照合する。シグナリング接続、ルーム参加、ピア発見、保管先への要求と応答、記録の適用、一覧表示の順に確認する。表示されない場合は、最後に確認できた段階とその後のエラーを記録する。手動で復元できた場合も、自動表示とは別に結果を記録する。

### 準備

1. Node.js 24 と固定済み依存を用意し、タグごとに GDM World の基準コミットを使い捨てのディレクトリに展開する。そのコピーの [`src/config.ts`](../src/config.ts) で `GLOBAL_ROOM_ID` と `CATALOG_SCOPE_ID` を、それぞれ試行ごとに新しく生成した一意な値に置き換える。`APP_ID` は `gdm-world` のまま使う。署名にはカタログ P2P のルーム、Vault の鍵と自動ルーム導出にはスコープ ID が使われる。 [署名付きレコード](../src/lib/wires.ts)、[Vault の鍵とルーム導出][mv-crypto]
2. テスト機にそのタグのリリースビルドを用意し、バイナリーの絶対パスを `TEST_MISTL` に、空の状態ディレクトリの絶対パスを `TEST_STATE` に設定する。`TEST_INSTANCE` には試行専用の英数字64文字以内の名前を設定する。すべての CLI に同じ `--state-dir` と `--instance` を渡す。`build-info` の `version`、`commit`、`mistlib_version` を対象タグと照合する。タグからビルドする場合も、対応するリリース手順の依存リビジョンとバージョン設定を使用する。 [インスタンスと状態ディレクトリ][mistl-runtime]、[v0.3.0 のビルド定義][release-030]、[v0.4.0-beta.1 のビルド定義][release-040]

   ```sh
   mistl_test() {
     "$TEST_MISTL" --state-dir "$TEST_STATE" --instance "$TEST_INSTANCE" "$@"
   }
   mistl_test build-info
   mistl_test daemon start
   mistl_test config set update.auto_check false
   mistl_test config set update.auto_apply false
   mistl_test config set update.auto_restart false
   mistl_test daemon status
   mistl_test key did
   ```

3. 開発サーバー用の空きポートを `TEST_PORT` に設定し、使い捨てのコピーで `npm run dev -- --host localhost --port "$TEST_PORT" --strictPort` を実行する。各プロファイルで開発サーバーが表示する `/worlds/` の URL を開き、管理者 DID の設定後も同じオリジンを使う。ブラウザーの同期を無効にし、JSON 用、コード連携用、Vault の管理者用、投稿用、復元用にそれぞれ別のプロファイルを使う。復元用は復元操作まで未使用のままにする。カタログ P2P、Vault、およびコードから導出される一時ルームには、試験用クライアントだけを参加させる。

### 操作と合否条件

1. **JSON 取り込み。** JSON 用プロファイルの **ブラウザー DID** を `JSON_LEAF` に設定し、`mistl_test key delegate --leaf "$JSON_LEAF"` の出力を同じプロファイルの **委譲 JSON を貼り付け** に入力して **委譲を保存** を押す。`key did` と同じルート DID と委譲の有効期限が表示され、再読み込み後も残ることを確認する。次に、未連携のコード連携用プロファイルの **ブラウザー DID** を `PAIR_LEAF` に設定し、`JSON_LEAF` と異なることを確認する。`mistl_test key delegate --leaf "$PAIR_LEAF"` の出力を JSON 用プロファイルに貼り付けて保存を試す。エラーが表示され、先に保存した連携が再読み込み後も維持されることを確認できれば合格。JSON 用プロファイルを閉じる。
2. **コード連携。** 空の状態ディレクトリでは外部接続が無効になっている。`mistl_test network on` は再起動を予約して戻るので、再起動中に一時的に応答が途切れた場合も `mistl_test network status` を繰り返し、`"state": "on"` を確認してから `mistl_test key pair` を実行する。コード連携用プロファイルの **設定 → 高度な設定 → mistl と連携** にコードを入力して **連携する** を押す。CLI が `paired: delegated to … (app: gdm-world)` を出し、その leaf がブラウザー DID と一致することを確認する。画面に `key did` と同じルート DID と委譲の有効期限が表示され、再読み込み後も連携が残れば合格。確認後はコード連携用プロファイルを閉じる。 [v0.3.0 の再起動処理][network-restart-030]、[v0.4.0-beta.1 の再起動処理][network-restart-040]
3. **保存。** 管理者用プロファイルの **ブラウザー DID** を取得し、開発サーバーの `VITE_ROOT_ADMIN_DIDS` に設定して同じポートで再起動する。同じオリジンを同じプロファイルで再読み込みし、**承認管理** が開けることを確認する。**分散保管庫** を自動モードのまま使い、パネルに表示された mistl ルームを `ESCROW_ROOM` に設定する。登録と再起動の後、`daemon status` の `build` が `build-info` と一致することを確認する。コード連携と同じように `network status` が `"state": "on"` を返すまで待ち、その後 `status-json` の対象ルームが `configured: true` かつ `joined: true` になるまで待つ。 [デーモンの状態とビルド情報][daemon-status]

   ```sh
   mistl_test escrow rooms add "$ESCROW_ROOM"
   mistl_test daemon restart
   mistl_test network on
   mistl_test network status
   ```

   `"state": "on"` を確認してから、ビルド情報と escrow の参加状態を確認する。

   ```sh
   mistl_test daemon status
   mistl_test escrow status-json
   ```

   `joined: true` になったら `mistl_test escrow slots "$ESCROW_ROOM"` を実行し、見出し行だけで、新規ルームに保存済みのスロットがないことを確認する。

   1. 管理者用プロファイルはサイトを1タブだけ開き、**設定 → 開発者向けオプション → 接続ステータスを表示** を有効にする。管理者画面で投稿用プロファイルのブラウザー DID をメンバーとして承認する。投稿用プロファイルで試行中に識別できる名前の作品を2件投稿し、管理者側に両方が同期されたら詳細リンク（`#/p/<作品 ID>`）と投稿者 DID を控え、投稿用プロファイルを閉じる。管理者側のヘッダーメニューが **接続済み · 0 ピア** になるまで待つ。 [作品の詳細リンク](../src/components/ProjectCard.tsx)、[接続状態の表示](../src/app.tsx)、[書き込み担当の判定](../src/lib/network.ts)
   2. 進行中の保存があれば完了を待つ。**今すぐ保存** を押し、2件の同期後に始まった保存が **保存中…** から **保存しました** に移ったことを確認する。この順序を確認できた自動保存でもよい。削除前に始まった保存がすべて完了した時点で、`mistl_test escrow slots "$ESCROW_ROOM"` から対象スロットの最新の `SEQ` を控える。
   3. 管理者として1件を削除し、一覧から消えたことと **接続済み · 0 ピア** を確認する。**今すぐ保存** を押し、削除を確認した後に始まった保存が **保存中…** から **保存しました** に移るのを待つ。同じスロットの `SEQ` が削除前に控えた値より進めば合格。自動保存の場合も、削除の反映、**保存中…**、**保存しました** の順で記録する。保存する内容は ACK より先に確定し、自動保存で変更が保存済みなら手動保存はスキップされる。開始順を追えなかった場合は、削除前から記録できる状態で試行をやり直す。保存を確認したら、管理者用プロファイルを閉じる前に、次の復元手順にある開発者ツールの方法で削除した作品の `signature` を控える。 [削除記録の発行][runtime]、[Vault セッション][session]
4. **復元。** 既存の GDM World のプロファイルをすべて閉じ、保存したデーモンを稼働させたまま、保存と削除を反映したスロットと `SEQ` があることを確認する。同期とデータのインポートを使っていない未使用のプロファイルで、保存時と同じ設定のサイトを初めて開く。これにより、初回アクセス時のサイト保存領域（localStorage、IndexedDB、OPFS）は空になる。復元用のプロファイルではサイトを1タブだけ開く。**分散保管庫** で同じ mistl ルームを確認し、**今すぐ復元** で **復元しました** が表示されることを確認する。自動で復元済みなら同じ状態を確認する。接続ステータスを有効にし、カタログが **接続済み · 0 ピア** の状態で以下の確認を行う。

   1. 残した作品が元の作品 ID と投稿者 DID で表示され、削除済み作品が表示されず、公開の **仲間** 一覧（`#/people`）に投稿者 DID のプロフィールリンク（`#/u/<投稿者 DID>`）があることを確認する。一覧にはカタログで承認が有効な DID が載る。 [仲間一覧](../src/components/PeoplePage.tsx)、[一覧の承認判定](../src/lib/identity/gdmBackend.ts)
   2. 署名付き削除記録は、管理者用と復元用の各プロファイルで、ブラウザーの開発者ツールから確認する。`AppShell` の `const self = runtime.getSelf()` にブレークポイントを置き、ページを切り替えて再描画を止める。コンソールで `catalog.tombstones.get('<削除した作品 ID>')` を評価し、`type` が `gdmw:project-delete`、`projectId` が対象作品の ID、`fromId` が管理者のブラウザー DID であることを確認する。復元側では `signature` が保存側で控えた値と一致することも確認する。復元時に `readRecord` が署名を検証し、削除権限の判定を通った記録が `catalog.tombstones` に入る。確認後はブレークポイントを解除して実行を再開する。 [AppShell](../src/app.tsx)、[カタログアダプター][adapter]、[記録の検証](../src/lib/wires.ts)、[削除の評価](../src/lib/catalogStore.ts)
   3. 画面の確認と署名付き削除記録の照合がすべて通れば合格。`catalog.tombstones` に対象の記録がない場合や署名が異なる場合は不合格。試行後は `mistl_test daemon stop` で試験専用デーモンを停止する。

前提条件を満たしたうえで操作を実施し、期待結果を満たせなかった場合は **不合格** とし、止まった操作と画面・CLI のエラーを記録する。前提条件を満たせず実施できなかった操作は **未計測** とし、揃わなかった条件を記録する。各操作は個別に判定し、前提が揃う後続の操作は続ける。実施した各セルには、合否、日時、ブラウザーの版、`build-info` のバージョンとコミット、隔離に使った設定項目、確認できた画面状態や `SEQ` を記録する。復元の証跡には、削除記録の有無と署名の一致・不一致を記録する。公開用の証跡では、ルームや DID の値を試行内で一貫したラベルに置き換え、照合に使った署名の値、ペアリングコード、委譲 JSON の原文、鍵素材を除く。

[gdm]: https://github.com/metaverse-gdm/gdm-web-world/commit/6d2cc2f94e1ed30e32bf08effac7f7aeb82324a6
[gdm-lock]: https://github.com/metaverse-gdm/gdm-web-world/blob/6d2cc2f94e1ed30e32bf08effac7f7aeb82324a6/package-lock.json
[mistl-030]: https://github.com/tik-choco/mistl/commit/ba20778c71f60b0351008b26de5ae991f7eb3ae5
[mistl-040]: https://github.com/tik-choco/mistl/commit/1a58ae86ca3dd3ba6dfe06376e5305adaf371ed5
[cargo-030]: https://github.com/tik-choco/mistl/blob/ba20778c71f60b0351008b26de5ae991f7eb3ae5/Cargo.lock
[cargo-040]: https://github.com/tik-choco/mistl/blob/1a58ae86ca3dd3ba6dfe06376e5305adaf371ed5/Cargo.lock
[net-030]: https://github.com/tik-choco/mistl/blob/ba20778c71f60b0351008b26de5ae991f7eb3ae5/src/net/mod.rs#L495-L522
[net-040]: https://github.com/tik-choco/mistl/blob/1a58ae86ca3dd3ba6dfe06376e5305adaf371ed5/src/net/mod.rs#L481-L506
[config-040]: https://github.com/tik-choco/mistl/blob/1a58ae86ca3dd3ba6dfe06376e5305adaf371ed5/src/config.rs#L96-L117
[network-restart-030]: https://github.com/tik-choco/mistl/blob/ba20778c71f60b0351008b26de5ae991f7eb3ae5/src/daemon/mod.rs#L821-L837
[network-restart-040]: https://github.com/tik-choco/mistl/blob/1a58ae86ca3dd3ba6dfe06376e5305adaf371ed5/src/daemon/mod.rs#L821-L837
[key-030]: https://github.com/tik-choco/mistl/blob/ba20778c71f60b0351008b26de5ae991f7eb3ae5/src/cli.rs#L356-L388
[key-040]: https://github.com/tik-choco/mistl/blob/1a58ae86ca3dd3ba6dfe06376e5305adaf371ed5/src/cli.rs#L356-L388
[pair-030]: https://github.com/tik-choco/mistl/blob/ba20778c71f60b0351008b26de5ae991f7eb3ae5/src/identity/pairing.rs
[pair-040]: https://github.com/tik-choco/mistl/blob/1a58ae86ca3dd3ba6dfe06376e5305adaf371ed5/src/identity/pairing.rs
[delegation-030]: https://github.com/tik-choco/mistl/blob/ba20778c71f60b0351008b26de5ae991f7eb3ae5/src/identity/delegation.rs#L42-L114
[delegation-040]: https://github.com/tik-choco/mistl/blob/1a58ae86ca3dd3ba6dfe06376e5305adaf371ed5/src/identity/delegation.rs#L42-L114
[escrow-cli-030]: https://github.com/tik-choco/mistl/blob/ba20778c71f60b0351008b26de5ae991f7eb3ae5/src/cli.rs#L630-L670
[escrow-cli-040]: https://github.com/tik-choco/mistl/blob/1a58ae86ca3dd3ba6dfe06376e5305adaf371ed5/src/cli.rs#L630-L670
[escrow-doc-030]: https://github.com/tik-choco/mistl/blob/ba20778c71f60b0351008b26de5ae991f7eb3ae5/docs/escrow.md#L17-L36
[escrow-doc-040]: https://github.com/tik-choco/mistl/blob/1a58ae86ca3dd3ba6dfe06376e5305adaf371ed5/docs/escrow.md#L17-L36
[mistl-runtime]: https://github.com/tik-choco/mistl/blob/ba20778c71f60b0351008b26de5ae991f7eb3ae5/src/runtime.rs#L70-L108
[release-030]: https://github.com/tik-choco/mistl/blob/ba20778c71f60b0351008b26de5ae991f7eb3ae5/.github/workflows/release.yml
[release-040]: https://github.com/tik-choco/mistl/blob/1a58ae86ca3dd3ba6dfe06376e5305adaf371ed5/.github/workflows/release.yml
[daemon-status]: https://github.com/tik-choco/mistl/blob/ba20778c71f60b0351008b26de5ae991f7eb3ae5/src/daemon/mod.rs#L855-L864
[mistai-pairing]: https://github.com/tik-choco-lab/mistai/blob/ad0bffb63f6766f0860ca6e8e739d38e21fbe8ce/src/identity/pairing.ts
[mistai-delegation]: https://github.com/tik-choco-lab/mistai/blob/ad0bffb63f6766f0860ca6e8e739d38e21fbe8ce/src/identity/delegation.ts
[did-pairing]: ../src/lib/didPairing.ts
[runtime]: ../src/lib/runtime.ts
[controllers]: ../src/lib/vault/controllers.ts
[adapter]: ../src/lib/vault/catalogAdapter.ts
[session]: https://github.com/tik-choco-lab/mistvault/blob/v0.4.1/src/session.ts
[mv-panel]: https://github.com/tik-choco-lab/mistvault/blob/v0.4.1/src/elements/ScopeVaultPanelElement.ts
[mv-client]: https://github.com/tik-choco-lab/mistvault/blob/v0.4.1/src/core/client.ts
[mv-crypto]: https://github.com/tik-choco-lab/mistvault/blob/v0.4.1/src/core/crypto.ts
