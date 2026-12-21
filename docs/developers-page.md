# 開発者の方へ

対象画面は `#/developers`。フッターの「開発者の方へ」から開きます。公開までは既定で非表示で、ビルド時に `VITE_DEVELOPERS_PAGE=on` を設定したときだけリンクと画面が有効になります（[config.ts](../src/config.ts)）。[DevelopersPage.tsx](../src/components/DevelopersPage.tsx) が表示を担当し、[i18n.ts](../src/i18n.ts) に日本語・英語・簡体字中国語の案内を収録しています。

## 説明の根拠

- **mistseed の機能・導入・開発状況**。同梱の `node_modules/@tik-choco/mistseed/README.ja.md`（0.3.1）の「特徴」「導入」「クイックスタート」「互換性」「ステータス」と各モジュールの説明を参照しました。[npm の 0.3.1](https://www.npmjs.com/package/@tik-choco/mistseed/v/0.3.1)
- **GDM World での利用**。シグナリングには mistseed と同じ設定の同梱コピーを使います。共有プロフィールの検証・復元では mistseed の `acceptProfileRecord` を使います。[mistClient.ts](../src/lib/mistClient.ts)・[mistSignaling.ts](../src/lib/mistSignaling.ts)・[sharedProfiles.ts](../src/lib/identity/sharedProfiles.ts)
- **控えを預かる手順と保持の上限**。ルームの登録・解除、再起動、外部接続、ステータス、容量制限、書き込み鍵による削除、最新と直前の計 2 世代の保持は mistl の escrow 仕様を参照しました。[mistl docs/escrow.md（v0.4.0-beta.1 時点）](https://github.com/tik-choco/mistl/blob/1a58ae86ca3dd3ba6dfe06376e5305adaf371ed5/docs/escrow.md)・[mistl 互換表](mistl-compatibility.md)
- **共有カタログに含まれる履歴と復元時の扱い**。公開範囲と画像、公開スコープからの鍵の導出、記録の署名検証と承認・削除の再判定は README の記載に従います。`catalogAdapter.ts` の `snapshot` はカタログ記録と共有プロフィールを含みます。`catalogStore.ts` の `mergeRecords` は署名で重複を除きながら和集合を保つため、削除済みの投稿の元の記録と削除記録も履歴に残ります。[README の共有カタログ Vault](../README.md#共有カタログ-vault)・[catalogAdapter.ts](../src/lib/vault/catalogAdapter.ts)・[catalogStore.ts](../src/lib/catalogStore.ts)

## 公開日

公開日: 2026-12-21 に develop へ実装。実際の mistl デーモンでの保存・復元の確認後に main へ反映して公開する（未確認の間は保留）。2026-12-21 に、ほかの変更を main へ出すため、既定で非表示にする切り替えを追加した。公開時は既定を有効に変えるか、本番ビルドで `VITE_DEVELOPERS_PAGE=on` を設定する
