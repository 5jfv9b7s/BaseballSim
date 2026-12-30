# 新版をスマートフォンで試す

2026年12月31日　試作版0.9.2.1　Windows / `reboot/pennant-prototype`

## 起動

WindowsのPowerShellで新版の作業フォルダーへ移動します。初回はNode.js 24.15以降の24系と `npm.cmd ci` で導入した依存パッケージを使います。Cloudflaredは `.tmp/tools/cloudflared.exe`、次にPATH上の順で探します。このPCには公式のWindows x64版 2026.12.2 をGit管理外に配置し、配布元のSHA-256を照合しました。別のPCでは [Cloudflaredの公式配布先](https://github.com/cloudflare/cloudflared/releases) から2026.9.2以降を導入します。

```powershell
Set-Location 'E:\NoNewFolder\games\baseballSim-reboot'
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\Start-RebootPhone.ps1
```

起動時に、PINを受け取るメールアドレスを1件入力します。入力を省く場合は現在のPowerShellの環境変数 `PENNANT_PHONE_EMAIL` を使えます。Wranglerが有効な場合は `-WranglerEmail` でログイン中のアドレスを利用できます。今回のWranglerは認証期限切れだったため、指定されたアドレスを直接設定しました。Quick Tunnelはアカウントの再認証なしで利用できます。[Cloudflare Quick Tunnels](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)

起動スクリプトが新版をビルドし、PC内の `127.0.0.1` の空きポートで静的配信を始めます。Cloudflaredは `--allowed-mail` 付きで接続し、HTTPSのURLとQRコードを出します。PNGは `.tmp/reboot-phone/phone.png` です。PCを起動したままスマホの通常ブラウザーでQRを開き、登録したメールアドレスを入力して「Send login code」を押します。届いたPINをCloudflareの画面に入力すると `/reboot.html` に戻ります。

配信対象は `dist-reboot/reboot.html` と `assets/` 直下にあるハッシュ付きのJS、CSS、SVG、MP3です。起動時にメモリへ読み込み、GET・HEADに限定します。開発サーバーの5174番ポート、ソース、設定、Git、セーブやQRのファイルは配信対象外です。トンネル専用の空設定を使い、既存のCloudflare環境はそのままです。アドレスやURLをリポジトリに記録せず、ログとQRは `.tmp/` に置きます。

## 表示・更新・停止

作業フォルダーで目的に合う行を1つ実行します。

| 操作 | PowerShell |
| --- | --- |
| URLとQRを再表示し認証への転送を確認 | `powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\Start-RebootPhone.ps1 -Show` |
| 最新のコードで再ビルドし、同じURLで差し替える | `powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\Start-RebootPhone.ps1 -Refresh` |
| スマホ用の配信とトンネルを停止 | `powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\Stop-RebootPhone.ps1` |

更新時はゲーム内で保存を完了させ、`-Refresh` が終わったらスマホを再読み込みします。再ビルドに失敗しても直前に読み込んだファイルを使います。起動済みの状態で通常の起動コマンドを再実行すると、既存のURLを表示します。

`HTTPS not ready` が出た場合は、トンネルを維持したまま `-Show` で確認します。今回、発行直後は公開DNSの反映に時間がかかりました。認証への転送を確認できると `HTTPS: Cloudflare Access sign-in available.` と表示します。接続ログは `.tmp/reboot-phone/phone-error.log` です。停止後に再起動すると新しいホスト名になります。

## セーブの退避と復元

保存先は端末・ブラウザー・オリジンごとのIndexedDBです。PCの `http://127.0.0.1:5174`、スマホのQuick Tunnel、再起動後の新しいURLはそれぞれ独立しています。前のURLに残ったセーブは、新URLから直接開けません。

1. **停止やURL変更の前に** 編成を確定し、進行と保存の完了を待ちます。「システム → セーブ・ロード」で使う枠の「エクスポート」を押します。
2. ダウンロードが始まらない場合は「ファイルを保存する」を押し、端末の「ファイル」や「ダウンロード」で `.pennant` のサイズを確認します。大きいセーブは完了まで画面を開いておきます。
3. 新しいURLや別の端末で「インポート」からそのファイルを選びます。検査に成功すると別の球団史の自動保存が追加されます。日付と球団を確認してから開きます。
4. 再開できるまで元のファイルを保持してください。未確定の編成下書きや音量設定は端末ごとに残ります。

## 自動検証

Windows上の独立した一時ブラウザープロファイルで確認しました。

| 対象 | 結果 |
| --- | --- |
| 公開HTTPS | TLS検証成功。未認証のHTML・JS・ソースパス等を302でCloudflare Accessへ転送。Pixel 7相当のChromiumでサインイン画面の200応答、メール入力欄、`isSecureContext`、`crypto.subtle` を確認 |
| 静的配信 | PCのループバック上でHTMLと20素材をビルド結果と照合。旧版・Git・ソース・開発用パス等10種類は404。停止と再起動、同じURLの再ビルド、QRの再表示を確認 |
| PC・スマホ相当のプレイ | ループバック上の同じ配信サーバーで新規開始、キャンプ・オープン戦・公式戦を進行。PCからスマホ相当へ移行し、4月2日の保存から再開 |
| 縦横・タッチ | ChromiumのPixel 7相当、WebKitのiPhone 13相当で縦横の切替、選手交換、守備位置変更、編成中の下書き復元、成績表を確認 |
| 中断とセーブの往復 | 自動進行中に `pagehide` と `pageshow` を発生させ、4月3日で中断・保存。両ブラウザーの書き出しを別のPCプロファイルへ取り込み、同日から再開 |
| 音響 | ChromiumでBGM・SE、消音、中断時の停止と復帰を確認。Windows版WebKitの検証環境はWeb Audioを使えず、無音で操作を継続できることを確認 |
| コード | 型検査、専用ビルド、配信・保存に関するテスト2件が成功 |

公開URLの自動確認は認証画面までです。PIN入力後の実機プレイは次の項目で確認します。自動試験は `node --test tests/reboot-phone.test.ts tests/reboot-mobile.test.ts` で再実行できます。起動中にPlaywrightでプレイ確認を繰り返す場合は `.tmp/reboot-phone/phone.log` の `Local port` の数字を `REBOOT_PHONE_PORT` に設定し、`node scripts/reboot-mobile.mjs` を実行します。テストデータは `.tmp/reboot-qa/mobile/` に出力します。

### 新規開始時の選手データ読み込み

初期名簿の動的読み込みに失敗する事例を受け、2026年の選手データをWorkerに同梱しました。更新前の画面を開いていた場合は、同じURLで再読み込みしてから新規開始してください。初回のWorkerは約1.64 MB（圧縮前）です。840人の生成は通常日程の新規開始時に行います。

更新後の静的配信で、旧名簿モジュールの要求を遮断する設定にしてPixel 7相当のChromiumとiPhone 13相当のWebKitを確認しました。どちらも旧モジュールへの要求は0件で、新規開始、2月1日の自動保存、再読み込み後の再開まで成功しました。初期名簿・配信・保存の関連テスト5件と型検査も成功しました。

## 実機で確認する項目

- [ ] Android ChromeまたはiOS Safariで認証後にタイトルが開く。新規開始で球団を選択し、キャンプを終えて日程を進められる。
- [ ] 編成で選手を交換し、縦横を切り替えても編集が残る。下部メニューと操作ボタンが画面端に隠れない。
- [ ] 操作後にBGMとSEが鳴る。ミュート、アプリ切り替え、画面ロック後の再開を確認する。
- [ ] 日程進行中に別アプリへ移動し、戻ったときに保存状態を確認する。同じURLを再度開き、保存された日付から再開する。
- [ ] `.pennant` をダウンロードし、別の端末でインポートして球団と日付を照合する。

次の工程ではWorkers Static Assetsで新版専用の固定URLを用意し、PC停止中にも遊べるようにする予定です。固定URLへの移行時もセーブはファイルで引き継ぎます。PWAはその後の工程です。
