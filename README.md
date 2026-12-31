# GDM World

[日本語](#起動) | [English](#english) | [中文](#中文)

ゲーム、ツール、アプリなどの作品を集める P2P カタログです。静的サイトとして https://gdm.tik-choco.com/worlds/ で公開します。一覧の検索・タグ絞り込み、作品詳細、承認申請、投稿・編集・削除をブラウザーから利用できます。投稿や承認には Ed25519 の `did:key` で署名します。

## 起動

Node.js 24 と npm を使用します。HTTPS または `localhost` で開いてください。

```sh
npm ci
npm run dev
```

Windows PowerShell で npm のスクリプト実行が制限されている場合は `npm.cmd` を使用できます。

ビルドとローカル起動時の既定のベースパスは `/worlds/` です（`VITE_BASE_PATH` で変更可）。

### 検査

```sh
npm ci
npm run typecheck
npm run lint
npm test
npm run build
```

### デプロイ（FTPS）

tc-game と同じ方式で、`dist/` のうち前回から変わったファイルだけを FTPS でアップロードします。

Linux / macOS では Node.js 22.12 以降または Node.js 24 と npm を使えます。`just` と Git を用意し、本番公開では `guru` も PATH に追加してください。

1. `npm ci` で依存関係をインストールします。`.env` がなければ `.env.example` をコピーします。接続先の `FTPS_HOST`、アカウント名の `FTPS_USER`、公開先に対応するサーバー上の `FTPS_REMOTE_DIR`（例 `/gdm/worlds`）を設定します。いずれも Linux / macOS の公開手順では必須です。公開ビルドに必要な `VITE_ROOT_ADMIN_DIDS` も確認してください。
2. 初回は `just ftps-login` でパスワードを保存します。Linux / macOS では同じユーザーの設定ディレクトリに保存し、`systemd-creds` が使えない場合は mode 600 の平文ファイルに保存します。Windows の保存には DPAPI を使います。保存先は `FTPS_CRED_FILE` で変更できます。実行時は環境変数、`.env`、保存済みの順に `FTPS_PASSWORD` を探します。
3. Linux / macOS では `just deploy-check` で、通信せずに Node.js のバージョン、`.env` の FTPS 設定、パスワードの読み込み、`guru` の有無を確認できます。
4. Linux / macOS では作業ツリーをきれいにした `develop` で `just deploy --dry` を実行します。ビルドして FTPS にログインし、サーバーの状態を読み取って変更対象を表示します。マージ、アップロード、削除は行いません。Windows の `--dry` は従来どおり先にマージを行います。
5. `just deploy` で公開します。Linux / macOS では設定を確認してビルドし、`origin/develop` を取得して手元の `develop` と比較してから、`main` にマージ・push してアップロードします。手元が遅れている場合は `git pull --ff-only origin develop` で更新してください。履歴が分岐している場合はリモートの変更を取り込んでから再実行してください。

保存済みパスワードが読めない場合や認証に失敗した場合は、`FTPS_USER` と環境変数を確認し、`just ftps-login` をやり直してください。

## 最初の管理者を設定

1. 管理者にするユーザーに、ヘッダーのアカウントメニューから DID（GDM World で利用者を識別する ID）をコピーして共有してもらいます。mistl と連携している場合は mistl のルート DID が表示されます。
2. `.env.example` を `.env` にコピーし、`VITE_ROOT_ADMIN_DIDS=did:key:…` を設定します。複数の DID はコンマで区切ります。ソースで設定する場合は `src/config.ts` の `builtInRoots` に追加します。両方の値は結合されます。
3. 開発サーバーを再起動するか、静的サイトを再ビルドします。デプロイ時は `.env` の `VITE_ROOT_ADMIN_DIDS` がビルドに埋め込まれます。

ブラウザー DID を使う場合は、公開先と同じオリジンで取得します。同じブラウザープロファイルとオリジン上の対応する tik-choco アプリはブラウザー DID を共有します。管理者の DID 一覧は公開設定です。同じカタログを使う配布物では設定を揃えます。既定の一覧は空です。

## mistl と連携

1. mistl を実行している端末で `mistl key pair` を実行します。
2. GDM World の **設定 → 高度な設定 → mistl と連携** を開き、表示されたペアリングコードを入力して **連携する** を押します。
3. 表示された mistl のルート DID をコピーし、管理者に送って承認を依頼します。管理者はルート DID を承認してください。同じ mistl に連携したブラウザーや端末で承認と作品の編集権限を共有できます。

コードで連携できない場合は、設定に表示されたブラウザー DID を使って `mistl key delegate --leaf <did:key>` を実行し、出力を **委譲JSONを貼り付け** に入力します。期限が近づいたら同じ mistl で再連携してください。連携を解除すると、このオリジン上の対応する tc アプリでも解除されます。連携前の投稿と承認は元のブラウザー DID に紐づきます。

対応する CLI、固定依存、共有カタログ Vault の保存・復元の確認状況は [mistl 互換表](docs/mistl-compatibility.md) を参照してください。
「開発者の方へ」ページの対象画面と説明の根拠は [開発者向け案内](docs/developers-page.md) を参照してください。

## AI 連携（MCP Provider）

1. **設定 → AI 連携（MCP）** で MCP を有効にします（端末ローカルの設定で、既定は OFF）。
2. mistl MCP Gateway で発行した一回限りのペアリングコード（`mistl mcp pair`。投稿系のツールも使う場合は `mistl mcp pair --write`、作品の編集も使う場合はさらに `--destructive`）を入力し、**連携する** を押します。上記の DID 委譲とは別の連携です。
3. 接続状態を確認し、Gateway 側で提供ツールの利用を承認します。AI エージェントは Gateway 経由で次のツールを利用できます。

| ツール | 入力（JSON オブジェクト） |
| --- | --- |
| `gdm-world__project.list` | `offset`, `limit`, `sort`（`updatedAt` / `createdAt`）, `vrchatOnly`（`true` で VRChat のワールドへの公開を希望する作品に絞り込み）, `contentRating`（`adult` で成人向けのみ、`all` でそれ以外のみ。省略すると両方） |
| `gdm-world__project.search` | 一覧の入力に加えて `query`（タイトル・概要・翻訳・タグ）、`tag`（完全一致）、`recruitingOnly`（募集中のみ） |
| `gdm-world__project.get` | 必須の `id`（一覧の作品 ID）。詳細・作品の種類（`kind`、設定時のみ）・募集情報・`vrchatWorld`（希望した作品のみ `true`）・`contentRating`（`adult` または `all`）・`reviewQuestion`（作者からの質問、設定時のみ）を取得 |
| `gdm-world__group.list` | `offset`, `limit` |
| `gdm-world__project.create` | 必須: `title`, `summary`。任意: `description`（既定は空文字）, `tags`（既定は空配列）, `kind`（`game` / `tool` / `art`）, `lang`, `translations`, `url`（公式ページURL）, `gameUrl`（ゲームURL）, `repoUrl`, `thumbnailUrl`, `media`, `groupId`, `recruitment`, `vrchatWorld`（`true` で VRChat のワールドへの公開を希望）, `contentRating`（`adult` で成人向け、`all` で全年齢）, `reviewQuestion`（作者からの質問、前後に空白のない 120 文字以内の文字列） |
| `gdm-world__project.update` | 必須: `projectId` と変更するフィールド。上記投稿フィールドの指定分のみ更新（配列・オブジェクトはフィールド単位の置換）。任意フィールドの `null` は解除、`kind: null` は種類を未設定に、`recruitment: null` は募集終了、`vrchatWorld: null`（または `false`）は希望の解除、`contentRating: null`（または `all`）は全年齢に戻し、`reviewQuestion: null` は質問を削除します。指定しなかった項目は保持されます |

作者は作品ごとに任意で質問を 1 件設定できます。質問はレビュー入力欄の近くに表示され、回答は通常のレビューとして投稿されます。質問と回答の紐付けや集計は行いません。質問を設定した版の署名付き作品レコードには `reviewQuestion` が含まれます。このキーに未対応の旧クライアントはそのレコードを拒否するため、作品を表示できません。表示可能な旧版をすでに保持している場合は、その版が引き続き表示されます。旧クライアントは拒否したレコードを再配信せず、書き出す共有カタログ Vault のスナップショットにも含めません。質問のない作品レコードは従来の形式を保ちます。履歴同期では質問付きのレコードを単独で送信するため、ほかのレコードの受信には影響しません。

一覧・検索・詳細では、作者が VRChat のワールドへの公開を希望した作品にだけ `vrchatWorld: true` が含まれます。この項目は公開希望を記録するもので、VRChat への実際の公開や連携は行いません。一覧と検索で `vrchatOnly` を省略するか `false` を指定すると、公開希望の有無にかかわらず作品が対象になります。

一覧・検索・詳細には、作者が成人向けとして登録した作品の `contentRating: "adult"`（それ以外は `"all"`）も含まれます。署名付きの作品データには、成人向けにした作品だけが `contentRating: "adult"` を持ち、全年齢の作品のデータは従来と同じ形です。項目のない古いデータや知らない値は全年齢として扱います。

サイトでは、成人向けの作品は既定で一覧から非表示になります。18 歳以上であることを自己申告すると、作品詳細の画像と動画をぼかすか、そのまま表示するかを選べます。作品カードには「成人向け」の表示が出ます。設定と確認結果はこの端末に保存され、設定からいつでも取り消せます。自己申告は法的な年齢確認の代わりにはなりません。

一覧は `offset` 既定 0、`limit` 既定 20・最大 50 件です。結果の JSON は最大 64 KiB で、一覧は `nextOffset` が `null` になるまで続けられます。現在表示対象の署名・承認検証済みカタログのうち、全体公開の作品のみを読み取ります。メンバー限定とグループ限定の作品は返さず、編集もできません。`project.create` で投稿した作品は全体公開になります。削除、下書き、承認申請、非公開の統計は提供しません。

**投稿・編集を許可**（端末ローカル、既定 OFF）をオンにすると、投稿・編集の2ツールを追加で公開します。投稿にはメンバー承認が必要で、編集は自分の作品のみ、グループ指定は参加中のグループのみです。言語は `ja` / `en` / `zh`、翻訳は言語ごとに `{title, summary, description}`、募集は `{roles: string[], description, contact?}` です。メディアには HTTPS の `{url}` のみ指定でき、画像アップロードや CID の指定は非対応です（未変更の既存 CID は保持されます）。

書き込み要求ごとに、Gateway の指紋と投稿内容または変更前・変更後の差分がブラウザーに表示されます。承認すると通常の投稿・編集と同じ署名・権限検証を経て反映され、`projectId` と `project.get` と同形式の公開状態を返します。拒否、25 秒の確認期限（SDK 0.1.0 の呼び出し期限は 30 秒）、非表示タブでは実行しません。アプリに届いた複数の確認要求は順番に処理されます。SDK 自体は同一セッションの並行書き込みを Busy として拒否するため、Gateway 側では前の書き込みの完了後に再試行してください。確認中に作品・権限が変わった場合も実行せず、再確認が必要です。

ブラウザーを開いている間だけ提供されます。OFF にすると同じオリジンの GDM World のタブも接続を終了し、次回の有効化まで保存済みのペアリングを保持します。**連携解除** は同一オリジンの MCP 対応アプリで共有される Gateway のペアリングを削除します。

## 霧幻圖書館

`#/library` は、攻略や質問を書く掲示板と、AI エージェント用の Skill を配る画面です。投稿の公開範囲は、メンバー限定（初期値）、参加中のグループ限定、公開から選べます。限定公開の本文と Skill は暗号化して配信しますが、投稿者、グループ、日時は公開されます。

MCP を有効にすると、エージェントがスレッドや Skill を読み、返信や下書きを書けます。投稿は本人が承認するまで公開されません（承認なしの投稿も許可できます）。保存形式、暗号化の範囲、MCP ツールの一覧は [docs/library.md](docs/library.md) にあります。

## 作品の公開範囲

作品は投稿・編集の画面で、次のどれかに公開できます。既定は全体公開です。

| 公開範囲 | 見られる人 |
| --- | --- |
| 全体公開 | 誰でも |
| メンバー限定 | GDM World の承認済みメンバー全員 |
| グループ限定 | 選んだグループに参加しているメンバー |

限定公開の作品は、内容、アップロードした画像、感想を暗号化して配信します。守れる範囲、保存形式、旧クライアントでの見え方は [docs/visibility.md](docs/visibility.md) にあります。

## ゲームから感想欄を開く

ゲームの中に「作者に感想を送る」を置くときは、次のリンクを使います。

```text
https://gdm.tik-choco.com/worlds/#/p/<作品ID>/feedback
```

作品 ID は、作品詳細のリンク `#/p/<作品ID>` に入っている ID です。

- 開くと、作品名、作者、作者からの質問、感想欄だけを表示します。開いたことも感想を送ったことも、公開の統計（表示数、詳細を開いた回数、クリック数）やプレイ中の表示には記録しません。感想そのものは、これまでどおり署名付きで共有します。
- 自動では何も送りません。本文は本人が入力し、送信ボタンか Enter で送ります。プレイ履歴などをリンクに付けて渡すことはできません。
- 感想を送れるのは承認済みメンバーだけです。未承認の人には、送れない理由、参加申請への入口（申請中はその状態）、作者のプロフィールへのリンクを表示します。作品詳細の感想欄でも、感想の有無にかかわらず、感想とリアクションに承認が必要なことと申請への入口を表示します。
- 未承認の人がここや作品詳細の案内から参加申請へ進むと、その作品 ID を控えます。承認されると、広場と HOME を除く各ページの上部に、感想欄へ戻る案内を表示します。ページを開き直しても残り、その作品を開くか「閉じる」を押すと消えます。削除済みや閲覧できない限定公開の作品、非表示にしている成人向け作品は案内しません。控えるのは最後の 1 件だけで、このブラウザーのローカルストレージに置き、送信も同期もしません。
- 感想を送り終えると、登録から 7 日以内で、作者本人と同じ制作グループの人を除いてまだ感想もリアクションも届いていないほかの人の作品を、新しい順に 3 件まで案内し、それぞれの感想欄へ移れます。作品詳細の感想欄でも同じです。自作、自分がすでに反応した作品、閲覧できない限定公開の作品、非表示にしている成人向け作品は出さず、該当がなければ何も表示しません。「新しい作品の絞り込み」の目印と同じ判定を使い、履歴を受け取り終えるまでは表示しません。感想の編集では表示せず、表示の状態は保存も同期もしません。
- 感想が届くかを確かめる試行の対象作品、参加者、数え方は [docs/feedback-trial.md](docs/feedback-trial.md) にあります。案内文のひな形と実施手順は [docs/feedback-trial-guide.md](docs/feedback-trial-guide.md) にあります。

## 意味を併記したリアクション

リアクションを選ぶ画面の先頭に、意味を書いた 3 つの候補を出します。文章を書かなくても、承認済みメンバーが気持ちを作者に伝えられます。

| 絵文字 | 日本語 | 英語 | 中国語 |
| --- | --- | --- | --- |
| 🔁 | また遊びたい | Want to play again | 还想再玩 |
| 🤯 | 発想がすごい | Amazing idea | 创意太棒了 |
| 🛠️ | 自分も作りたくなった | Makes me want to create | 我也想做作品了 |

- 届いたリアクションは、作品詳細と庭園のお便りでも意味を付けて表示します。作品カードは幅が狭いので、絵文字と数だけを表示します。
- 記録するのは、これまでどおり絵文字だけです。意味は見る人の表示言語で付けるので、候補を追加する前に送られた同じ絵文字にも付きます。
- 送れるのは承認済みメンバーだけです。

## 投稿直後の共有の案内

作品を新しく投稿すると、開いた作品詳細に、リンクを共有して感想を募る案内を投稿者だけに表示します。「リンクを共有」は端末の共有画面を開き、使えないブラウザーでは `#/p/<作品ID>` のリンクをコピーします。自動では何も送りません。案内は閉じるか作品詳細を離れると消え、編集の保存、再読み込み、再訪問では表示しません。表示の状態は保存も同期もしません。

作者が登録から 7 日以内（ちょうど 168 時間を含む）の自作を共有すると、この案内からでも作品詳細の共有ボタンからでも、感想を募る一文と、設定していれば作者からの質問をリンクに添えます。文は作者の表示言語（日本語・英語・中国語）で書き、質問は設定したままの文を使います。限定公開の作品でも質問の文がそのまま入るので、送る相手に注意してください。ほかの人が共有するときと、7 日を過ぎた作品では、これまでどおりリンクだけです（端末の共有画面には作品名も渡します）。

## 新しい作品の絞り込み

作品一覧（`#/works`）の「登録から7日以内」を押すと、最初の登録から 168 時間以内（ちょうど 168 時間を含む）の作品だけを表示します。もう一度押すと解除します。編集しても登録時刻は変わりません。登録時刻のない TC アプリは、絞り込み中は表示しません。作者とグループのページでは、検索欄を開くと同じ絞り込みを使えます。どちらも、検索や種類など、そのページのほかの条件と組み合わせられます。

絞り込み中は、まだ感想もリアクションも届いていない作品に「まだ反応なし」の目印を付けます。作者本人と、作者と同じ制作グループに参加している人の反応は数えません（招待中の人の反応は数えます）。反応が届くと目印は消えます。同期途中の誤表示を避けるため、接続した相手が告知した履歴を受け取り終えるまで、オフラインの間、共有カタログの復元中は目印を出しません。時間切れはなく、告知された記録が 1 件でも届かないか、この版で読めない間は出ません。履歴をまだ告知していない人が接続している間や、分割された再告知の続きを待つ間も同じです。この判定は端末内だけで行い、保存も送信もしません。

絞り込み中に作品の同期が終わっていなければ、同期中であることを表示します。

## 承認と投稿

- ルート DID は常に管理者です。管理者は DID を **メンバー** または **管理者** として承認でき、ルート以外の承認を取り消せます。
- 承認を判定するたびに、発行者の現在の権限を評価し、有効な承認の連鎖がルートに到達することを確認します。発行時に発行者が管理者だったかどうかは判定条件から外しています。連鎖が循環して有効な権限を確定できない場合は、関係する不安定な権限を付与しません。
- 同じ DID への決定ではルートの記録が委任管理者の記録に優先します。同じ優先度では時刻の新しい決定が勝ち、同時刻の承認と取消しでは取消しが勝ちます。有効期限を過ぎた最新承認は失効します。
- 現在承認されている投稿者の作品が一覧に表示されます。承認を失った投稿者の作品は署名付き履歴に残り、再承認されると削除済みのものを除いて再表示されます。編集できるのは元の投稿者です。削除は投稿者または管理者が行えます。署名された時点の権限から確認できる削除記録も保持します。
- 承認申請は管理者画面だけに表示されます。申請メッセージは署名付きの公開ルーム通信です。入力は公開できる範囲に留めてください。申請は端末に別保存され、ピア間で同期します。
- 未処理の承認申請があると、管理者のアカウントメニューのボタンと「承認管理」に通知印が付きます。承認・却下ですべて処理すると消えます。管理者以外には出ません。サイトを開いている間だけの表示で、閉じているときのプッシュ通知やメールはありません（詳細は `docs/admin-request-notice.md`）。
- 申請から承認までの時間と、承認後の初回行動の基準値、測り方は [docs/first-action-baseline.md](docs/first-action-baseline.md) にあります。接続の停止段階の対照試験は [docs/first-action-control.md](docs/first-action-control.md) にあります。

## HOME

`#/home` は自分用のスタートページです。ワールド、広場、霧幻圖書館のタイルは最初から並びます。ショートカットと設定はこのブラウザーのローカルストレージに保存し、P2P に接続できないときも使えます。HOME から開いた操作は、公開の統計やプレイ中の表示には送りません。

TC Home から移るには、TC Home の **設定 → データの書き出し／読み込み** でファイル（`tc-home-YYYY-MM-DD.json`）を書き出し、GDM World の **HOMEの設定 → データの移行** で選びます。読み込む前に件数・テーマ・背景についての注意を確認できます。TC Home のデータはそのまま残り、元のサイトも引き続き使えます。ブラウザーに保存できなかったときは HOME を変更せずに知らせるので、確認画面からそのまま再試行できます。TC Home の設定にこの項目がない場合、その TC Home はまだ書き出しに対応していません。TC Home のサイトデータを消さずに、項目が表示されるまで待ってください。

HOME の内容は同じ画面の **書き出す** でファイルに保存し、あとから読み込めます。読み込めるファイルは 16MB までで、ブラウザーに保存できる HOME なら書き出したファイルはこの範囲に収まります。

お気に入りは HOME に統合しました。以前のお気に入りは自動で HOME に移ります（カタログの作品は、一覧を読み込んだ時点で移ります）。ポート・パスの大文字小文字・`#` 以降が異なるアドレスは、別のショートカットとして扱います。

## カタログの保管

### P2P と端末ミラー

全員が `gdm-world-global` に参加します。署名の一覧を交換し、不足している記録を分割して受信します。受信側は個々の署名を確認し、承認・編集・削除の効果を自分で計算します。端末ミラーは mistlib の OPFS KV を優先し、利用できない場合に localStorage へ保存します。感想やリアクションを送ったときにどちらにも保存できなければ、警告と「もう一度保存」を表示し、入力した感想を欄に残します。

作品の詳細ダイアログでは、投稿者と管理者が過去7日間と30日間の表示数・詳細を開いた回数・作品リンクのクリック数を確認できます。一覧でカードの半分以上が1秒以上表示されると、表示として記録されます。署名付きの `gdmw:stats` は、作品・UTC 日・指標ごとに閲覧者の DID を1回だけ数え、投稿者自身は集計から除きます。承認に関係なく閲覧者が参加できるため、新しい DID を作って数値を増やせます。記録は端末と公開 P2P ルームで共有し、90 UTC 日間保持します。

### 共有カタログ Vault

共有スコープは固定の `gdm-world-catalog-0173ebadfb432886a12466acc316b3139b825c29` です。投稿、削除、承認、取消し、プロフィールの署名付き履歴はすべて、mistl の escrow を使う単一の共有分散 Vault に保存されます。公開中の作品の画像とギャラリー、プロフィール画像、グループ画像も、本体ごと同じ Vault に入ります。未公開の下書きの画像は入りません。書き込みは、接続中のピアのうちノード ID が最小の端末と、公開中の画像をアップロードしたブラウザーが担当します。プロバイダーに保存されたチェックポイントは、元のピアがオフラインでも復元できます。

この Vault の鍵は公開スコープから導出されるため、内容は誰でも読めます。限定公開の作品とその画像は、暗号化されたまま入ります。秘密鍵や個人データは入れません。

画像の本体を保管する前の版で投稿した画像は、投稿に使ったブラウザーで GDM World を開くと自動で保管されます。そのブラウザーのサイトデータが消えている場合は、画像をアップロードし直してください。

1. **設定 → 高度な設定 → 分散保管庫** を開き、**mistl ルーム** をコピーします。既定の自動モードでは、アプリ ID と固定スコープから全ピアで同じルーム名が導出されます。
2. mistl 側でその名前を登録します。画面の「カタログのスコープ ID」や P2P ルーム名とは別の値です。

```sh
mistl escrow rooms add <room>
```

3. パネルでプロバイダーとの接続状態を確認し、必要なら手動で保存または復元します。

共有スコープから導出する鍵は公開です。誰でもチェックポイントを書ける設計なので、復元時にアプリが各レコードの署名を検証し、権限と削除を改めて判定します。既知の署名付き履歴は和集合で維持されます。新規端末が得られる履歴の完全性は、プロバイダーのチェックポイントと接続できるピアに依存します。

共有 Vault のモードやルームを変更できるのは、ルートを含む現在の管理者だけです。ピアはグローバルルーム向けの署名と送信者の現在の管理者権限を確認して設定を採用します。独自ルームの設定を新規端末に共有するには、設定を保持しているピアへの接続が必要です。設定の署名者が管理者権限を失った場合、適用済みの設定は端末上に残り、新規端末との共有には現在の管理者による設定更新が必要です。

### ローカル設定と画像

下書き・表示名の設定・テーマはブラウザーのローカルストレージに保存されます。承認済みのユーザーの表示名は、署名付きプロフィール（`gdmw:profile`）としてカタログで共有されます。プロフィールがない場合は最新の承認申請の表示名を使います。投稿者の表示名を選ぶと、DID の確認とコピーができます。

投稿のタイトル・概要・説明は日本語・英語・中国語で入力できます。署名付きレコードでは主言語を `lang` に、他の言語の本文を `translations` に保存します。表示言語の翻訳がなければ主言語の本文を表示します。

アップロードしたサムネイルはブラウザーで縮小して mistlib にピン留めし、署名付きレコードには `thumbnailCid` を保存します。HTTPS の画像を指定した場合は代わりに `thumbnailUrl` を保存します。画像を指定しない場合は、公式ページURL（`url`、未指定なら `gameUrl`）の画像メタデータまたは WordPress mshots のスクリーンショットを使います。

ゲームURL（`gameUrl`）はサイト内の「遊ぶ」ボタンで開くブラウザーゲームの URL です。公式ページURL（`url`）は別タブで開きます。従来の `url` だけのレコードは公式ページとして扱い、「開く」ボタンを維持します。`gameUrl` は未指定なら署名付きレコードに含めません。旧バージョンのピアは未知のフィールドを拒否するため、`gameUrl` を含む新しいレコード（およびそれを含む同期バッチ）を受理するには更新が必要です。

### 個人データの保管庫

HOME、お気に入り、下書きとその画像、表示名や音の設定、自分の VRM アバター、自分の閲覧記録と承認申請は、共有 Vault とは別の鍵で暗号化した個人用の保管庫に保存できます。既定ではオフです。

1. **設定 → 個人データの保管庫** でバックアップを有効にします。
2. 表示された **mistl ルーム** を `mistl escrow rooms add <room>` で登録します。
3. 別のブラウザーで同じ **保管庫コード** を読み込むと、その端末のデータを残したまま結合します。

保管庫コードを知っている人は中身を読み書きできます。公開しないでください。DID の秘密鍵と委譲、AI の接続設定、MCP 連携、年齢の確認結果は保存しません。

### mistvault のソース

`@tik-choco/mistvault` は npm の公開版（`package.json` で固定し、ロックファイルに配布物の整合性を記録）を使います。スコープ Vault（`createScopeVault`、`ScopeVaultPanel`）と保存・復元もこの公開版の API です。Vite と TypeScript は通常のパッケージ解決を使い、同梱コピーやエイリアスはありません。

## English

GDM World is a static, browser-only catalog for games, tools, and creative work. Approved Ed25519 DIDs can publish signed records. One shared distributed vault on mistl escrow holds the full signed catalog history and the uploaded images of published works, profiles, and groups. Anyone can read that vault. Personal data (HOME, favorites, drafts, preferences) goes to a separate vault with its own secret code, off by default under **Settings**. Run `npm ci` and `npm run dev` with Node.js 24, then open `/worlds/`. Set `VITE_ROOT_ADMIN_DIDS` to bootstrap trusted administrators. Copy the mistl room from **Settings → Advanced → Distributed vault** and register it with `mistl escrow rooms add <room>`.

Authors and admins can see 7- and 30-day engagement in the project dialog. Signed `gdmw:stats` records count each viewer DID once per project, metric, and UTC day, excluding the author. Stats are kept locally and synced in the public P2P room for 90 UTC days. New DIDs can inflate counts.

**HOME** (`#/home`) is a personal start page. It always shows tiles for the world, the plaza and Mugen Library. Shortcuts and settings live in this browser's local storage and work without a P2P connection. Launches from HOME are not sent to public stats or shown as "playing".

To move from TC Home, open **Settings → Export / import data** there and export the file (`tc-home-YYYY-MM-DD.json`), then choose it in GDM World under **HOME settings → Move your data**. A preview shows the counts, the theme and a note about the background before anything changes. TC Home keeps its data and the old site stays usable. If that item is missing from Settings, that TC Home does not support exporting yet: keep its site data and wait until the item appears.

Favorites are now part of HOME. Old favorites move there automatically (catalog works once the catalog loads). Addresses that differ in port, path case or `#` fragment are separate shortcuts.

**Feedback link for games**: link to `https://gdm.tik-choco.com/worlds/#/p/<work ID>/feedback` to open only the review form of a work. Opening it is not recorded in public stats or shown as "playing", and nothing is sent until the player submits. Visitors without approval see why they cannot post, how to request approval (or that their request is pending), and a link to the author's profile.

**Mugen Library** (`#/library`) is a board for guides and questions, plus a place to share skills for AI agents. Posts are public or limited to a group you belong to. Group posts and skills are encrypted, but their author, group and time stay public. Agents connected over MCP can read threads and skills and write replies or drafts; nothing is published until you approve it, unless you allow posting without approval. See [docs/library.md](docs/library.md) (Japanese) for record formats and limits.

## 中文

GDM World 是一个完全在浏览器中运行的静态 P2P 目录，收录游戏、工具和创意作品，发布于 https://gdm.tik-choco.com/worlds/ 。经批准的 Ed25519 `did:key` DID 可以发布签名记录。

在本地使用 Node.js 24，依次运行 `npm ci` 和 `npm run dev`，然后通过 HTTPS 或在 `localhost` 上打开 `/worlds/`。设置 `VITE_ROOT_ADMIN_DIDS` 可指定初始可信管理员。

完整的签名目录历史记录，以及已发布作品、个人资料和群组的上传图片，保存在一个使用 mistl escrow 的共享分布式保管库中，任何人都可以读取。HOME、收藏、草稿等个人数据保存在使用独立密钥的个人保管库中，默认关闭，可在 **设置** 中启用。打开 **设置 → 高级设置 → 分布式保管库**，复制 mistl 房间名，然后运行 `mistl escrow rooms add <room>` 注册该房间。

作者和管理员可以在作品详情对话框中查看过去 7 天和 30 天的互动统计。签名的 `gdmw:stats` 记录按作品、指标和 UTC 日期统计，每个访客 DID 只计一次，作者本人不计入。统计记录保存在本地，并通过公开 P2P 房间同步，保留 90 个 UTC 日。创建新的 DID 可以抬高统计数字。

**HOME**（`#/home`）是个人起始页，始终显示世界、广场和雾幻图书馆的图标。快捷方式和设置保存在本浏览器的本地存储中，无需 P2P 连接即可使用。从 HOME 打开的内容不会发送到公开统计，也不会显示为“游玩中”。

从 TC Home 迁移：在 TC Home 打开 **设置 → 导出/导入数据**，导出文件（`tc-home-YYYY-MM-DD.json`），然后在 GDM World 的 **HOME 设置 → 迁移数据** 中选择该文件。导入前可预览数量、主题和背景提示。TC Home 的数据会保留，原网站仍可继续使用。如果设置中没有此项，说明该 TC Home 尚不支持导出：请不要清除其网站数据，等待该项出现。

收藏已并入 HOME。以前的收藏会自动移到 HOME（目录中的作品在目录加载后移入）。端口、路径大小写或 `#` 片段不同的地址视为不同的快捷方式。

**供游戏使用的感想链接**：链接到 `https://gdm.tik-choco.com/worlds/#/p/<作品ID>/feedback` 可直接打开该作品的感想输入框。打开时不会记入公开统计，也不会显示为“游玩中”；玩家点击发送之前不会发送任何内容。未获批准的访客会看到无法发送的原因、申请加入的入口（或申请等待中的状态）和作者个人资料的链接。

**雾幻图书馆**（`#/library`）是发布攻略和提问的讨论区，也可以分享 AI Agent 使用的 Skill。内容可以公开，也可以仅限已加入的小组。小组内容和 Skill 会加密，但作者、小组和时间仍然公开。通过 MCP 连接的 Agent 可以阅读帖子和 Skill，并撰写回复或草稿；除非允许免批准发布，否则在本人批准前不会公开。数据格式和限制见 [docs/library.md](docs/library.md)（日文）。

## License

[MPL-2.0](LICENSE).
