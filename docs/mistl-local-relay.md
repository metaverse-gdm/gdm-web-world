# HTTPS からの mistl リレー接続の調査記録

## 固定版での動作

`@tik-choco/mistlib` は `0.7.3-beta.6`、`@tik-choco/mistlib-web` は `0.3.1-beta.5`。ラッパーの `normalizeOptions()` は `nostr_auto` を Nostr モードと判定し、`nostr` の既定値を補ったうえで、`inviteSalt` と `inviteCode` が空でない文字列であることを検査する。`mode` は入力の値を保持し、`MistNode.init()` が設定を JSON にして `init_with_config()` に渡す。WASM は `nostr_auto` を `NostrAuto` として読み込み、このモードでループバック優先を有効にする。 [モードの定義][mode]、[WASM の初期化][wasm-init]、[シグナリングの選択][bootstrap]

同梱のラッパーと WASM をオフラインで初期化し、WASM の `get_config()` が `nostr_auto` と既存の invite 値を返すことを確認した。公開リレーを先頭に置いた模擬リレー一覧では、両方のループバック URL が開いた場合、公開リレーへの接続試行はなかった。両方で WebSocket の `error` を発火させると、ループバックの試行後に公開リレーへ進んだ。`relays: []` では既定の `relays.json` を取得するため、実際にローカルを試すには、その一覧に mistl が待ち受けるホストとポートが載っている必要がある。本番の一覧と rate limit への影響は計測していない。 [一覧 URL の既定値][relay-url]、[WASM の接続順][connection]、[mistl の既定ポートと TLS 設定][mistl-relay]

## ブラウザーの制限

- **混在コンテンツ。** WebSocket の接続処理は `ws://` を `http://` として Fetch に渡す。Secure Contexts では `127.0.0.1` と `localhost` が信頼できるループバックとして扱われるため、仕様上、HTTPS ページからこの 2 つのホストへの `ws://` が混在コンテンツだけを理由に一律に遮断されるわけではない。 [WebSockets Standard][websockets]、[Secure Contexts][secure-contexts]、[Mixed Content][mixed-content]
- **Private Network Access と Local Network Access。** 旧 PNA はプライベートなアドレス空間への接続に対するプリフライトを提案していた。Chrome の Local Network Access はサイトの権限で制御し、WebSocket も対象になり得る。ローカルの Chrome 159 の配布物に WebSocket 用のチェックを、Firefox 161 の配布物に WebSocket 用の設定とループバック接続の許可 UI を確認した。ブラウザーの版や設定、サイトに対する許可次第で、ループバックにリレーがあっても接続は失敗し得る。 [Chrome の PNA 解説][chrome-pna]、[Chrome の LNA 解説][chrome-lna]、[Chrome の WebSocket 対応][chrome-websocket]、[Firefox のローカルネットワーク権限][firefox-lna]
- **アプリでの扱い。** WASM はリレーの URL をブラウザー標準の `WebSocket` に渡す。ループバックが試行できる環境では `nostr_auto` が機能し、開けなければ公開リレーにフォールバックする。WASM はコンストラクターの例外、`error`、または接続タイムアウトで失敗を扱う。この作業ツリーに入っていた `nostr_auto` を使い、設定のコピーを protocol の基準ファイルにそろえた。ローカル試験サーバーの待受が実行環境の権限で拒否されたため、実ブラウザーでの到達性は未確認。 [WASM のソケット処理][socket]

混在コンテンツで平文 WebSocket が遮断される環境では、mistl にブラウザーが信頼する証明書を設定し、mistlib の設定またはリレー一覧に `wss://` のループバック URL を載せる。WASM のループバック判定は `wss://` にも対応済み。LNA の許可は `wss://` でも別途必要になる。mistlib 側で利用者に接続状況を伝える場合は、ループバックの接続失敗と公開リレーへのフォールバックを Web ラッパーへ通知し、利用者がサイト権限とリレー設定を確認できるようにする。ブラウザーから汎用の接続エラーだけが返る場合は原因を特定できない。 [ループバックの判定][loopback]、[mistl の TLS 設定][mistl-relay]、[Chrome の LNA 解説][chrome-lna]

ローカル検査では `npm run build`、`npm test --if-present`（956 件）、`npm run lint --if-present` が通過した。

[mode]: https://github.com/tik-choco-lab/mistlib/blob/v0.7.3-beta.6/mistlib-core/src/config/signaling.rs#L35-L48
[wasm-init]: https://github.com/tik-choco-lab/mistlib/blob/v0.7.3-beta.6/mistlib-wasm/src/app.rs#L203-L217
[bootstrap]: https://github.com/tik-choco-lab/mistlib/blob/v0.7.3-beta.6/mistlib-wasm/src/layers/wasm_l0.rs#L518-L538
[relay-url]: https://github.com/tik-choco-lab/mistlib/blob/v0.7.3-beta.6/mistlib-core/src/config/signaling.rs#L133-L139
[connection]: https://github.com/tik-choco-lab/mistlib/blob/v0.7.3-beta.6/mistlib-wasm/src/signaling/nostr/connection.rs#L56-L132
[socket]: https://github.com/tik-choco-lab/mistlib/blob/v0.7.3-beta.6/mistlib-wasm/src/signaling/nostr/connection.rs#L229-L343
[loopback]: https://github.com/tik-choco-lab/mistlib/blob/v0.7.3-beta.6/mistlib-core/src/signaling/nostr/relay_list.rs#L33-L47
[mistl-relay]: https://github.com/tik-choco/mistl/blob/v0.4.0-beta.1/docs/configuration.md#nostr-relay
[websockets]: https://websockets.spec.whatwg.org/#connections
[secure-contexts]: https://w3c.github.io/webappsec-secure-contexts/#is-origin-trustworthy
[mixed-content]: https://w3c.github.io/webappsec-mixed-content/#should-block-fetch
[chrome-pna]: https://developer.chrome.com/blog/private-network-access-preflight
[chrome-lna]: https://developer.chrome.com/blog/local-network-access
[chrome-websocket]: https://chromestatus.com/feature/5197681148428288
[firefox-lna]: https://support.mozilla.org/en-US/kb/control-personal-device-local-network-permissions-firefox
