// Japanese (日本語) translations of the Hisho admin UI.
// Written as [english, 日本語] pairs so duplicates are easy to spot (the tests check). Whole phrases only — see i18n.js.
// Terminology: 予約 booking · 顧客 customer · ボット bot · 要対応 needs you · 対応済み handled · 休業日 holiday/closure ·
//              引き継ぐ take over · 承認/却下 approve/decline · 無断キャンセル no-show.
// Please have a native speaker review these before shipping to Japanese users.
(function () {
  const pairs = [
    // ── Navigation ───────────────────────────────────────────────────────────
    ["Inbox", "受信箱"], ["Assistant", "アシスタント"], ["Business", "ビジネス"], ["Insights", "インサイト"],
    ["Needs you", "要対応"], ["Activity", "アクティビティ"], ["Boss Chat", "オーナーチャット"], ["Test Customer", "テスト顧客"],
    ["Knowledge Base", "ナレッジベース"], ["Calendar", "カレンダー"], ["Accounts", "顧客管理"], ["Broadcast", "一斉配信"],
    ["Bentos", "ベント"], ["Analytics", "分析"], ["Settings", "設定"], ["Search…", "検索…"], ["Hisho demo", "Hisho デモ"],
    ["running · local", "稼働中 · ローカル"], ["running", "稼働中"], ["live", "稼働中 · 本番"], ["Help: Off", "ヘルプ: オフ"],

    // ── Common words & buttons ───────────────────────────────────────────────
    ["Save", "保存"], ["Cancel", "キャンセル"], ["Delete", "削除"], ["Add", "追加"], ["Apply", "適用"], ["Clear", "クリア"], ["Back", "戻る"],
    ["Copy", "コピー"], ["Send", "送信"], ["Reply", "返信"], ["Open", "未対応"], ["Handled", "対応済み"], ["Dismiss", "閉じる"], ["Hide", "非表示"],
    ["Minimise", "最小化"], ["Exit", "終了"], ["Next", "次へ"], ["Loading…", "読み込み中…"], ["Today", "今日"], ["Day", "日"], ["Week", "週"], ["Month", "月"],
    ["Date", "日付"], ["Time", "時間"], ["Phone", "電話番号"], ["Status", "ステータス"], ["Type", "種類"], ["Notes", "メモ"], ["Message", "メッセージ"],
    ["Amount", "金額"], ["Amount ($)", "金額 ($)"], ["Description", "内容"], ["Description (optional)", "内容(任意)"], ["optional", "任意"], ["Total", "合計"],
    ["Balance", "残高"], ["Location", "場所"], ["Service", "サービス"], ["Services", "サービス"], ["Customer", "顧客"], ["Customers", "顧客"], ["Customer Name", "顧客名"],
    ["Price", "料金"], ["Price / Estimate", "料金 / 見積"], ["Title", "タイトル"], ["Source", "データ元"], ["Measure", "集計方法"], ["Display", "表示"],
    ["Days", "日数"], ["Group by", "グループ化"], ["Service filter", "サービスで絞り込み"], ["Status filter", "ステータスで絞り込み"], ["From", "開始"], ["To", "終了"],
    ["Mon", "月"], ["Tue", "火"], ["Wed", "水"], ["Thu", "木"], ["Fri", "金"], ["Sat", "土"], ["Sun", "日"],
    ["MON", "月"], ["TUE", "火"], ["WED", "水"], ["THU", "木"], ["FRI", "金"], ["SAT", "土"], ["SUN", "日"],
    ["Pages", "ページ"], ["Actions", "操作"], ["Recent", "最近"], ["Go to", "移動"], ["Do", "実行"], ["Try:", "試してみる:"], ["Failed", "失敗"], ["Sent", "送信済み"],
    ["Received", "受領"], ["Completed", "完了"], ["Cancelled", "キャンセル済み"], ["Upcoming", "予定"], ["count", "件数"], ["sum", "合計"], ["avg", "平均"], ["rate", "割合"],
    ["day", "日"], ["weekday", "曜日"], ["hour", "時間帯"], ["service", "サービス"], ["status", "ステータス"], ["number", "数値"], ["bar", "棒グラフ"], ["line", "折れ線"], ["list", "リスト"],
    ["manual", "手動"], ["appointments", "予約"], ["payments", "支払い"], ["feedback", "フィードバック"], ["messages", "メッセージ"], ["hour", "時間帯"],

    // ── Activity / Needs you ─────────────────────────────────────────────────
    ["Live Activity", "ライブアクティビティ"], ["polling every 2s", "2秒ごとに更新"], ["Message and booking activity", "メッセージと予約の動き"],
    ["No messages yet — waiting for customers", "まだメッセージはありません — お客様をお待ちしています"], ["⚠ Escalate", "エスカレーション"],
    ["Conversations waiting for a human", "人の対応を待っている会話"], ["All caught up", "すべて対応済みです"], ["Why:", "理由:"],
    ["mark handled when sent", "送信時に対応済みにする"], ["Mark handled", "対応済みにする"], ["Reopen", "再開"], ["Take over", "引き継ぐ"], ["Block", "ブロック"],
    ["Hand back to Hisho", "Hisho に戻す"], ["No handled conversations yet", "対応済みの会話はまだありません"], ["Nothing needs you right now", "今は対応が必要なものはありません"],
    ["You've taken over.", "引き継ぎ中です。"], ["Needs your approval", "承認が必要です"], ["Approve & tell them", "承認して通知"], ["Decline", "却下"], ["They're messaged either way.", "どちらの場合もお客様に連絡されます。"],
    ["Approved", "承認済み"], ["Declined", "却下済み"], ["Held for you — Hisho is paused for this customer", "保留中 — この顧客は Hisho が一時停止しています"],
    ["Held — no AI reply (limit reached)", "保留 — AI は返信していません(上限到達)"], ["Limited", "制限中"], ["Drafting from your reply…", "あなたの返信から下書き中…"],
    ["Press “Preview now” to see what today's digest would say.", "「今すぐプレビュー」を押すと、今日のダイジェストの内容を確認できます。"],

    // ── Getting started ──────────────────────────────────────────────────────
    ["Getting started", "はじめに"], ["You're set — Hisho is ready", "準備完了 — Hisho を使えます"], ["Show checklist", "チェックリストを表示"],
    ["Describe your business", "ビジネスについて入力"], ["Add your business name and the services you offer, so Hisho can talk about them.", "ビジネス名と提供サービスを入力すると、Hisho がそれについて案内できます。"],
    ["Set your hours & holidays", "営業時間と休業日を設定"], ["Hisho only offers times that fit. Review the weekly hours, add closures and how long each service takes.", "Hisho は空いている時間だけを提案します。週ごとの営業時間、休業日、各サービスの所要時間を設定してください。"],
    ["Connect an AI model", "AI モデルを接続"], ["Start LM Studio's local server (port 1234) with a chat model loaded — or pick a cloud provider in Settings.", "チャットモデルを読み込んだ LM Studio のローカルサーバー(ポート1234)を起動するか、設定でクラウドプロバイダーを選んでください。"],
    ["Teach it a few facts", "ナレッジを少し教える"], ["Prices, policies, address — anything customers ask. It escalates what it doesn't know instead of guessing.", "料金、ポリシー、住所など、お客様がよく聞くこと。分からないことは推測せずにエスカレーションします。"],
    ["Try it as a customer", "お客様として試す"], ["Chat with your bot in the Test Customer — nothing is sent to WhatsApp. Book something and see what happens.", "テスト顧客でボットと会話してみましょう。WhatsApp には何も送信されません。予約を試してみてください。"],
    ["Connect WhatsApp", "WhatsApp を接続"], ["When you're ready to go live, add your WhatsApp Business token and phone ID.", "本番運用の準備ができたら、WhatsApp Business のトークンと電話番号 ID を追加します。"],
    ["Add your phone for alerts", "通知用の電話番号を追加"], ["Escalation alerts and the morning digest are sent to your Owner Phone.", "エスカレーション通知と朝のダイジェストはオーナーの電話番号に送られます。"],
    ["Open settings", "設定を開く"], ["Set hours", "営業時間を設定"], ["AI settings", "AI 設定"], ["Open knowledge base", "ナレッジベースを開く"], ["Open Test Customer", "テスト顧客を開く"], ["WhatsApp settings", "WhatsApp 設定"], ["Add phone", "電話番号を追加"],

    // ── Boss chat / Test customer ────────────────────────────────────────────
    ["Talk directly to the bot — give instructions, ask questions", "ボットに直接話しかけて、指示や質問ができます"], ["The bot knows you're the boss — not a customer", "ボットはあなたをオーナーとして認識します(お客様ではありません)"],
    ["Active Instructions", "有効な指示"], ["Give an instruction or ask something…", "指示を入力するか、質問してください…"], ["Type as a customer…", "お客様として入力…"],
    ["Type as a customer — uses your real KB, instructions, and settings", "お客様として入力 — 実際のナレッジ・指示・設定を使用します"], ["Reset chat", "チャットをリセット"],
    ["Send a message to see how the bot responds to a real customer", "メッセージを送って、ボットが実際のお客様にどう応答するか確認しましょう"],
    ["Track my cancellations", "キャンセルを追跡して"], ["What couldn't you answer this week?", "今週、答えられなかったことは?"], ["We're closed Dec 24 to 26", "12月24日〜26日は休業です"], ["Show my schedule", "スケジュールを見せて"],
    ["Hi!", "こんにちは!"], ["I'd like to book a haircut", "ヘアカットを予約したいです"], ["How much is a color?", "カラーはいくらですか?"], ["What's your cancellation policy?", "キャンセルポリシーは?"],
    ["Do you sell gift cards?", "ギフトカードはありますか?"], ["I was charged twice and I'm unhappy", "二重に請求されて困っています"],
    ["You've taken over this customer — Hisho stays quiet. Answer from Needs you; hand back when you're done.", "この顧客を引き継ぎ中です — Hisho は応答しません。「要対応」から返信し、終わったら Hisho に戻してください。"],
    ["You (as the owner)", "あなた(オーナー)"], ["+ Save to KB", "+ ナレッジに保存"], ["saved", "保存しました"],

    // ── Knowledge base ───────────────────────────────────────────────────────
    ["What the bot knows — escalated questions appear below for you to answer and add", "ボットが知っていること — 回答できなかった質問が下に表示され、答えを追加できます"],
    ["Knowledge Base Content", "ナレッジベースの内容"], ["Strict Mode", "厳格モード"], ["Bot only answers from the knowledge base — escalates anything not covered", "ボットはナレッジベースにある内容だけに答え、ない場合はエスカレーションします"],
    ["Knowledge gaps — questions the bot couldn't answer (most-asked first)", "ナレッジの不足 — ボットが答えられなかった質問(多い順)"],
    ["No knowledge gaps — when the bot can't answer a question it will appear here", "ナレッジの不足はありません — ボットが答えられない質問はここに表示されます"],
    ["Add to KB", "ナレッジに追加"], ["Save to KB", "ナレッジに保存"], ["Turn into KB entry", "ナレッジ項目にする"], ["You already answered this:", "すでに回答済みです:"],
    ["Type the answer to add to the knowledge base...", "ナレッジベースに追加する回答を入力..."], ["asked once", "1回質問されました"], ["Recent messages", "最近のメッセージ"],
    ["Bot's note: Not in the knowledge base", "ボットのメモ: ナレッジベースにありません"], ["No pending questions", "保留中の質問はありません"],

    // ── Calendar ─────────────────────────────────────────────────────────────
    ["New Appointment", "新しい予約"], ["+ Add Appointment", "+ 予約を追加"], ["Add Appointment", "予約を追加"], ["No bookings yet", "まだ予約はありません"],
    ["New Calendar Subscription…", "新規カレンダー購読…"], ["Bot Booked", "ボットが予約"], ["Appointments", "予約"], ["Bookings", "予約"], ["Closed", "休業"], ["closed", "休業"], ["CLOSED", "休業中"],
    ["Move appointment", "予約を移動"], ["Move", "移動"], ["Move anyway", "それでも移動"], ["Moving…", "移動中…"], ["Let them know", "お客様に知らせる"],
    ["WhatsApp isn't connected here, so the note is saved to their chat only.", "ここでは WhatsApp が接続されていないため、メッセージはチャット履歴にのみ保存されます。"], ["Sent on WhatsApp.", "WhatsApp で送信されます。"],

    // ── Accounts ─────────────────────────────────────────────────────────────
    ["Customer financials and chat history", "顧客の支払い状況とチャット履歴"], ["Known Contacts", "登録済みの連絡先"], ["Last Seen", "最終確認"], ["Mark Paid", "支払い済みにする"], ["+ Add Payment", "+ 支払いを追加"],
    ["Money Received", "受取済み金額"], ["Outstanding", "未収金"], ["Chat History", "チャット履歴"], ["Payments", "支払い"], ["(real WhatsApp messages only)", "(実際の WhatsApp メッセージのみ)"], ["Paid up", "支払い済み"],
    ["Export CSV", "CSV を書き出す"], ["No customers yet — they appear once real WhatsApp messages arrive", "顧客はまだいません — 実際の WhatsApp メッセージが届くと表示されます"], ["Export to a spreadsheet", "スプレッドシートに書き出す"],
    ["No appointments", "予約なし"], ["Feedback Received", "受け取ったフィードバック"],

    // ── Broadcast ────────────────────────────────────────────────────────────
    ["Send a message to all or filtered contacts", "すべての連絡先、または絞り込んだ連絡先にメッセージを送信"], ["Audience", "対象"], ["Send Broadcast", "一斉配信を送信"],
    ["All contacts (chat history + appointments)", "すべての連絡先(チャット履歴 + 予約)"], ["Customers with appointments only", "予約のある顧客のみ"],

    // ── Bentos ───────────────────────────────────────────────────────────────
    ["Key business metrics at a glance", "主要な指標をひと目で確認"], ["Suggestions", "おすすめ"], ["Custom", "カスタム"], ["Make it", "作成"], ["Add bento", "ベントを追加"],
    ["Ask the AI: “track how many haircuts I do each weekday” …", "AI に頼む: 「曜日ごとのヘアカット件数を追跡して」…"],
    ["track revenue", "売上を追跡"], ["show no-shows", "無断キャンセルを表示"], ["busiest hours", "混雑する時間帯"], ["walk-ins", "飛び込み客"],
    ["You have every suggestion already — ask the AI for something custom.", "おすすめはすべて追加済みです — AI に自由に頼んでみましょう。"],
    ["A counter you tick yourself — e.g. walk-ins.", "自分でカウントする項目です(例: 飛び込み客)。"], ["Which days are busiest.", "最も忙しい曜日を把握します。"], ["Which hours to staff.", "人員を配置すべき時間帯を把握します。"],
    ["Which services earn their keep.", "稼いでいるサービスを把握します。"], ["How many bookings fall through.", "予約が流れてしまう割合を把握します。"], ["Customer satisfaction.", "顧客満足度を把握します。"], ["Cash actually received.", "実際に受け取った金額です。"], ["Inbound message volume.", "受信メッセージ数です。"],
    ["No data in this range yet", "この期間のデータはまだありません"], ["Today's bookings", "本日の予約"], ["Next 7 days", "今後7日間"], ["Bookings (30d)", "予約数(30日)"], ["No-show rate (90d)", "無断キャンセル率(90日)"],
    ["Revenue (30d)", "売上(30日)"], ["Top services (90d)", "人気サービス(90日)"], ["Busiest weekdays (90d)", "混雑する曜日(90日)"], ["Busiest hours (90d)", "混雑する時間帯(90日)"], ["Walk-ins (30d)", "飛び込み客(30日)"],
    ["Cancellation rate (90d)", "キャンセル率(90日)"], ["Avg rating (90d)", "平均評価(90日)"], ["Cash received (30d)", "入金額(30日)"], ["Messages per day (14d)", "1日あたりのメッセージ数(14日)"],

    // ── Analytics ────────────────────────────────────────────────────────────
    ["Messages — last 7 days", "メッセージ — 過去7日間"], ["Bookings — last 7 days", "予約 — 過去7日間"], ["Top Services", "人気サービス"], ["Customers with appointments", "予約のある顧客"], ["Refunded", "返金済み"],

    // ── Settings: sections ───────────────────────────────────────────────────
    ["Saved immediately to .env — bot reloads config on next message", "保存すると即時に反映されます — ボットは次のメッセージから新しい設定を使います"], ["Business Info", "ビジネス情報"], ["WhatsApp / Meta", "WhatsApp / Meta"],
    ["Business Name", "ビジネス名"], ["Business Hours (quick text)", "営業時間(簡易テキスト)"], ["Access Token", "アクセストークン"], ["Phone Number ID", "電話番号 ID"], ["Verify Token", "確認トークン"],
    ["Owner Phone (escalation alerts)", "オーナーの電話番号(エスカレーション通知)"], ["Country code, no + sign", "国番号付き、+ なし"], ["Appearance", "外観"], ["Light", "ライト"], ["Dark", "ダーク"], ["Auto", "自動"],
    ["Auto follows your device's light/dark setting. Saved in this browser.", "「自動」は端末のライト/ダーク設定に合わせます。このブラウザに保存されます。"], ["Language", "言語"], ["Interface language", "画面の言語"],
    ["Automation", "自動化"], ["24h Reminder", "24時間前リマインダー"], ["Message customer day before", "前日にお客様へ連絡"], ["1h Reminder", "1時間前リマインダー"], ["Message customer 1h before", "1時間前にお客様へ連絡"],
    ["Follow-up", "フォローアップ"], ["Ask for feedback 2h after", "2時間後にフィードバックを依頼"], ["Auto-confirm bookings", "予約を自動確定"], ["Bot confirms verified slot", "空き確認済みの枠をボットが確定"],
    ["Slot length (minutes)", "枠の長さ(分)"], ["Availability slot length", "予約枠の長さ"], ["Takeover auto-resume (hours)", "引き継ぎの自動再開(時間)"], ["Hisho resumes if you go quiet this long", "この時間返信がなければ Hisho が再開します"],
    ["Tap-to-reply buttons", "タップ返信ボタン"], ["Time slots, choices, reminders", "時間枠・選択肢・リマインダー"], ["Reply C / X to reminders", "リマインダーに C / X で返信"], ["\"C\" confirms, \"X\" cancels the booking", "「C」で確定、「X」でキャンセル"],
    ["Reminder messages", "リマインダーメッセージ"], ["24h reminder text", "24時間前の文面"], ["1h reminder text", "1時間前の文面"], ["Placeholders: {name} {service} {date} {time} {location} {business}", "使えるプレースホルダー: {name} {service} {date} {time} {location} {business}"], ["Same placeholders", "同じプレースホルダーが使えます"],
    ["Daily digest", "デイリーダイジェスト"], ["Morning digest", "朝のダイジェスト"], ["WhatsApp summary to your Owner Phone", "オーナーの電話番号に WhatsApp で要約を送信"], ["Send at", "送信時刻"], ["Your computer's local time", "お使いのコンピューターの現地時間"],
    ["Preview now", "今すぐプレビュー"], ["Send me one now", "今すぐ1通送る"], ["Tip: WhatsApp only delivers messages to you if you've messaged the business number in the last 24 hours (a Meta rule). Message it once a day, or use the Preview here.", "ヒント: WhatsApp は、過去24時間以内にあなたがビジネス番号へメッセージを送った場合のみ届けます(Meta のルール)。1日1回メッセージを送るか、ここのプレビューをご利用ください。"],
    ["LLM Connection & Server", "LLM 接続とサーバー"], ["AI Provider", "AI プロバイダー"], ["Local (LM Studio / Ollama)", "ローカル(LM Studio / Ollama)"], ["LM Studio / Ollama URL", "LM Studio / Ollama の URL"], ["API Key", "API キー"], ["Model", "モデル"], ["Server Port", "サーバーポート"],
    ["Restart required to apply", "反映には再起動が必要です"], ["Save Settings", "設定を保存"], ["Language", "言語"], ["Preferred Language", "優先する言語"], ["The language the bot defaults to", "ボットが基本的に使う言語"], ["Auto-detect Language", "言語を自動検出"], ["Reply in customer's language", "お客様の言語で返信"],

    // ── Settings: hours & holidays ───────────────────────────────────────────
    ["Hours & holidays", "営業時間と休業日"], ["Weekly hours", "週ごとの営業時間"], ["Right now:", "現在:"], ["Services & buffer", "サービスと余裕時間"], ["Service name", "サービス名"], ["Buffer between appointments", "予約間の余裕時間"],
    ["No durations set — every service uses the slot length.", "所要時間が未設定です — すべてのサービスが枠の長さを使います。"], ["Holidays & closures", "休業日・臨時休業"], ["No holidays set.", "休業日は設定されていません。"], ["+ Add holiday", "+ 休業日を追加"],
    ["Name (e.g. Christmas)", "名称(例: クリスマス)"], ["Special hours instead of closed", "休業ではなく特別営業時間にする"], ["Out-of-hours messages", "営業時間外のメッセージ"], ["AI knows you're closed (recommended)", "AI が休業中だと把握(推奨)"],
    ["Auto-reply once per closure", "休業期間ごとに1回自動返信"], ["Do nothing special", "特に何もしない"], ["Save hours & holidays", "営業時間と休業日を保存"], ["using your old text hours until you save", "保存するまで以前のテキストの営業時間を使用します"],
    ["closed", "休業"], ["min", "分"], ["keep the last", "直近の保持数:"], ["characters", "文字"], ["a day", "/日"], ["messages within", "通を超えたら(期間:"], ["(0 = no limit)", "(0 = 上限なし)"],

    // ── Settings: safety ─────────────────────────────────────────────────────
    ["Safety", "セキュリティ"], ["Protect against floods & spam", "大量送信・スパムから保護"], ["Limits per customer and per day", "顧客ごと・1日ごとの上限"], ["Ask me before the AI changes a booking", "AI が予約を変更する前に確認する"],
    ["Cancellations & reschedules wait for your OK", "キャンセルと日時変更はあなたの承認待ちになります"], ["Pause a customer after", "一時停止する条件:"], ["Shorten messages longer than", "メッセージを短縮する長さ:"], ["Stop AI replies after", "AI の返信を停止する件数:"],
    ["Blocked numbers", "ブロックした番号"], ["Hisho ignores everything a blocked number sends: no reply, no AI call, no record.", "ブロックした番号からの送信は一切無視されます(返信・AI 呼び出し・記録なし)。"], ["No blocked numbers.", "ブロックした番号はありません。"],
    ["Phone number (with country code)", "電話番号(国番号付き)"], ["Unblock", "ブロック解除"],

    // ── Settings: backup & calendar sync ─────────────────────────────────────
    ["Data & backup", "データとバックアップ"], ["Back up & restore", "バックアップと復元"], ["Everything Hisho knows lives in one file. A backup is a copy you can keep, move to another computer, or restore from.", "Hisho のデータはすべて1つのファイルに保存されています。バックアップは、保管・別のコンピューターへの移行・復元に使えるコピーです。"],
    ["Include API keys & tokens", "API キーとトークンを含める"], ["Leave off if the file will be stored somewhere shared. A restore keeps the keys already on this computer.", "共有の場所に保存する場合はオフのままにしてください。復元しても、このコンピューターのキーは保持されます。"],
    ["Download backup", "バックアップをダウンロード"], ["Restore from file…", "ファイルから復元…"], ["Automatic backups", "自動バックアップ"], ["Back up every day", "毎日バックアップ"], ["Back up now", "今すぐバックアップ"],
    ["Automatic backups are off.", "自動バックアップはオフです。"], ["Restore this backup?", "このバックアップを復元しますか?"], ["Restore", "復元"], ["Restoring…", "復元中…"], ["In the backup", "バックアップ内"], ["Right now", "現在"],
    ["Conversations", "会話"], ["Knowledge base (characters)", "ナレッジベース(文字数)"], ["Automatic", "自動"], ["Manual", "手動"], ["Before a restore", "復元前"],
    ["In the demo, downloads and exports work with the sample data; restoring and automatic backups are disabled.", "デモでは、ダウンロードと書き出しはサンプルデータで動作します。復元と自動バックアップは無効です。"],
    ["Calendar sync", "カレンダー連携"], ["Show Hisho's bookings in your calendar", "Hisho の予約をカレンダーに表示"], ["Block times when you're busy elsewhere", "他の予定で埋まっている時間をブロック"], ["Save & sync", "保存して同期"], ["Sync now", "今すぐ同期"], ["Stop syncing", "同期を停止"],
    ["Open in my calendar app", "カレンダーアプリで開く"], ["Make a new link", "新しいリンクを作成"], ["How to add it", "追加方法"], ["Not syncing yet.", "まだ同期していません。"], ["Secret address in iCal format", "iCal 形式の非公開アドレス"],
    ["Subscribe from web", "ウェブから購読"], ["Other calendars", "他のカレンダー"], ["Google Calendar:", "Google カレンダー:"], ["Apple Calendar:", "Apple カレンダー:"], ["Outlook:", "Outlook:"], ["From URL", "URL から"],

    // ── Dialogs, palette, misc ───────────────────────────────────────────────
    ["This replaces your current data with the backup's.", "現在のデータがバックアップの内容に置き換わります。"], ["A safety copy of what you have now is saved first, so you can undo it from the backup list.", "復元前に現在のデータの安全コピーを保存するので、バックアップ一覧から元に戻せます。"],
    ["New appointment", "新しい予約"], ["Add a holiday or closure", "休業日・臨時休業を追加"], ["Edit opening hours", "営業時間を編集"], ["Send a broadcast", "一斉配信を送る"], ["Ask the AI for a new bento", "AI に新しいベントを頼む"], ["Tell Boss Chat something", "オーナーチャットに伝える"],
    ["Add to the knowledge base", "ナレッジベースに追加"], ["Preview today's digest", "今日のダイジェストをプレビュー"], ["Calendar sync (Google / Apple / Outlook link)", "カレンダー連携(Google / Apple / Outlook リンク)"], ["Safety limits & blocked numbers", "セキュリティ上限とブロックした番号"],
    ["Download a backup", "バックアップをダウンロード"], ["Backups & restore", "バックアップと復元"], ["Export customers (CSV)", "顧客を書き出す(CSV)"], ["Export calendar to CSV", "カレンダーを CSV に書き出す"], ["Reset the test chat", "テストチャットをリセット"],
    ["Show the setup checklist", "セットアップのチェックリストを表示"], ["Start the guided tour", "ガイドツアーを開始"], ["Switch theme (auto / light / dark)", "テーマを切り替え(自動 / ライト / ダーク)"], ["Switch language (English / 日本語)", "言語を切り替え(English / 日本語)"], ["Reset the demo", "デモをリセット"],
    ["Search customers, bookings, pages — or type an action…", "顧客・予約・ページを検索 — または操作を入力…"], ["Nothing matches", "一致するものがありません"], ["move", "移動"], ["open", "開く"], ["close", "閉じる"], ["esc", "esc"],
    ["Reset demo", "デモをリセット"], ["Download", "ダウンロード"], ["your changes are private to you", "変更内容は他の人には見えません"], ["sample business", "サンプルのビジネス"],
    ["CSV", "CSV"], ["You already answered this", "すでに回答済みです"],
    ["Tutorial", "チュートリアル"], ["Tooltips", "ヒント"], ["Help off", "ヘルプ オフ"],
  ];

  const unit = { m: "分", h: "時間", d: "日" };
  const patterns = [
    [/^(\d+) waiting for you$/, (_, n) => `${n}件が対応待ち`],
    [/^(\d+) customers?$/, (_, n) => `${n}人の顧客`],
    [/^(\d+) customers? · (\d+) bookings? · (\d+) messages? this week$/, (_, c, b, m) => `顧客${c}人 · 予約${b}件 · 今週のメッセージ${m}件`],
    [/^(\d+) messages? · last updated (.+)$/, (_, n, t) => `メッセージ${n}件 · 最終更新 ${t}`],
    [/^(\d+) of (\d+) required done$/, (_, a, b) => `必須 ${a}/${b} 完了`],
    [/^(\d+) of (\d+) setup steps done$/, (_, a, b) => `セットアップ ${a}/${b} 完了`],
    [/^waiting just now$/, () => "たった今から待機中"],
    [/^waiting (\d+)([mhd]) ago$/, (_, n, u) => `${n}${unit[u]}前から待機中`],
    [/^handled (\d+)([mhd]) ago$/, (_, n, u) => `${n}${unit[u]}前に対応済み`],
    [/^asked (\d+)× · (\d+) customers$/, (_, n, c) => `${n}回 · ${c}人が質問`],
    [/^asked (\d+)×$/, (_, n) => `${n}回質問されました`],
    [/^\+(\d+) more$/, (_, n) => `ほか${n}件`],
    [/^Recent messages \((\d+)\)$/, (_, n) => `最近のメッセージ(${n})`],
    [/^(\d+) min$/, (_, n) => `${n}分`],
    [/^· (\d+) messages$/, (_, n) => `· メッセージ${n}件`],
    [/^Reply to (.+) on WhatsApp…$/, (_, who) => `${who} に WhatsApp で返信…`],
    [/^Note to (.+) \(optional\)$/, (_, who) => `${who} へのメモ(任意)`],
    [/^Let (.+) know$/, (_, who) => `${who} さんに知らせる`],
    [/^(\d+) saved(?: · last automatic backup (.+))?$/, (_, n, when) => `${n}件保存済み${when ? ` · 最後の自動バックアップ: ${when}` : ""}`],
    [/^Settings saved$/, () => "設定を保存しました"], [/^Hours & holidays saved$/, () => "営業時間と休業日を保存しました"], [/^Link copied$/, () => "リンクをコピーしました"],
    [/^Backup saved$/, () => "バックアップを保存しました"], [/^Calendar synced$/, () => "カレンダーを同期しました"], [/^Synced$/, () => "同期しました"], [/^Stopped syncing$/, () => "同期を停止しました"],
    [/^Added to knowledge base$/, () => "ナレッジベースに追加しました"], [/^Unblocked$/, () => "ブロックを解除しました"], [/^Handed back to Hisho$/, () => "Hisho に戻しました"],
    [/^You've taken over — Hisho is paused for this customer$/, () => "引き継ぎました — この顧客は Hisho が一時停止します"],
    [/^Approved — the customer has been told$/, () => "承認しました — お客様に通知済みです"], [/^Declined — the customer has been told$/, () => "却下しました — お客様に通知済みです"],
    [/^(.+) is blocked$/, (_, who) => `${who} をブロックしました`], [/^Theme: (.+)$/, (_, t) => `テーマ: ${{ Auto: "自動", Light: "ライト", Dark: "ダーク" }[t] || t}`],
  ];

  const api = { pairs, patterns };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else window.HishoI18nJa = api;
})();
