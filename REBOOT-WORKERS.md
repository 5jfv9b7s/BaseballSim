# 新版の固定テストURL

2027年1月2日　試作版0.9.3　`reboot/pennant-prototype`

## スマートフォン・PCから開く

[ペナントレースの固定テストURL](https://baseball-sim-reboot-test.shiokara-lab.workers.dev/) を通常のブラウザーで開き、テスト用アクセスコードを入力して「ゲームを開く」を押します。PCの開発サーバーやトンネルの起動は不要です。初回に発行したコードはPCの `.tmp/reboot-workers/secret.json` にある `PENNANT_PLAY_CODE` の値です。スマホ用QRは `.tmp/reboot-workers/phone.png` にあります。

認証済みのブラウザーでは30日間有効なCookieを使います。認証期限が切れたときは再入力します。Cookieとセーブは別々に管理されます。ブラウザーのサイトデータを消す前にセーブを退避してください。

Quick Tunnel・PCのローカル版・固定テストURLでは保存領域が分かれています。元の画面で「システム → セーブ・ロード → データ管理 → エクスポート」から `.pennant` を保存し、移行先の「インポート」から開きます。取り込んだ球団史は空き手動枠に追加されます。「ロード」でその番号を選択すると、次からはタイトルの「続きから」で再開できます。元のURLを開けない場合は、以前に書き出したファイルから再開できます。同じ固定URLで0.9.3を初めて使う際は、従来のプレイを保存してからページを再読み込みします。

## ホーム画面に追加する

認証後に「システム → セーブ・ロード」で「オフライン利用可」を確認します。「アプリを追加」またはブラウザーのメニューから追加し、アイコンから一度オンラインで開きます。最後の認証確認から7日間は通信できない場所でも起動できます。認証拒否時には再ログインしてください。

次の更新は同じ画面の「更新を確認」から行います。日程進行や編成を終えて保存を確認し、別タブを閉じて「更新して再起動」を選びます。端末やアプリの保存領域が異なる場合は上記の退避と取り込みを利用してください。[オフラインの条件・検証結果・実機チェックリスト](reports/reboot-pwa-0.9.3/README.md)

## 更新と配信範囲

旧版の `baseball-sim-test` と分け、`baseball-sim-reboot-test` 専用の `wrangler.reboot.json` を使用します。配信先は `workers.dev` の固定ホストです。プレビューURLは無効です。Static Assetsには `dist-reboot` の新版HTML、ハッシュ付きJS・CSS・SVG・MP3、アプリ用のマニフェスト、PNGアイコンとService Workerを渡します。素材ごとに認証を確認し、セッション確認用の応答と認証画面はオフラインキャッシュから除外します。[Static Assetsの設定](https://developers.cloudflare.com/workers/static-assets/binding/)

テスト用のコードはWorkerのシークレットに保存し、`run_worker_first` で素材への直接アクセスも検査します。コードはPOSTで送信し、ブラウザーにはそのまま保存せず、検証用の値をSecure・HttpOnly Cookieに入れます。ゲームの保存処理は端末内のIndexedDBで行います。[Wranglerの配信オプション](https://developers.cloudflare.com/workers/wrangler/commands/workers/)

WindowsのPowerShellで新版の作業フォルダーから実行します。Node.js 24系、`npm.cmd ci` とWranglerのログインが必要です。初回に作成したシークレットファイルはGit管理外です。アクセスコードを変更すると既存の認証は無効になるため、通常の更新では同じファイルを使います。

```powershell
npm.cmd run build:reboot
npm.cmd run cloudflare:reboot:dry-run
```

実際の配信は下記の1行で、再ビルド、対象ファイル照合、シークレット込みの更新を行います。

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\Deploy-RebootWorkers.ps1
```

## 固定URLでの動作確認

2026年12月31日の初回配信で、認証前の素材と誤ったコードは403、認証後のHTMLと素材全20ファイルはビルドとバイト単位で一致しました。旧版HTMLや開発用パス、Git設定など8種類の要求は404でした。型検査、ビルド、Wranglerのドライランも成功しました。

WindowsのPlaywrightから実際の固定URLに接続し、HTTPSと `crypto.subtle`、新規開始、2月1日の自動保存と再読込後の再開をPixel 7相当のChromiumとiPhone 13相当のWebKitで確認しました。

通常日程でPCからキャンプ、オープン戦、初戦を進行し、4月2日のセーブをスマホ相当のブラウザーに取り込みました。選手交換、守備変更、縦横切替、編成下書きの復元、日程の途中での中断・保存を確認。両環境からPCに移して4月3日から再開しました。ChromiumではBGM・SE、ミュート、復帰も確認済みです。Windows版WebKitの音声は無音時の動作を確認しました。

再検証は一時プロファイルで行い、テスト用セーブを `.tmp/reboot-qa/mobile/` に出力します。

```powershell
$env:REBOOT_WORKERS = '1'
node scripts/reboot-mobile.mjs
Remove-Item Env:REBOOT_WORKERS
```

スマートフォン実機の音声、画面ロック、ファイル保存は引き続き確認対象です。[実機チェックリスト](REBOOT-PHONE.md#実機で確認する項目)
