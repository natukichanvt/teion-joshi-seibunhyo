# 低音女子 成分表（VOICE COMPONENT LAB）

低いのに、響きは女性らしい。その聴感成分をブラウザ内で見える化する静的 Web アプリ（β版）です。

> **注意書き**  
> β版・お遊び判定です。スコアは声の聴こえ方の目安で、性別・身体・年齢や声の価値を判定するものではありません。マイクや部屋、話し方などの測定条件で結果は変わります。結果の受け取り・公開は自己責任でお願いします。本人の同意なく他人の声を測定・公開しないでください。

## 特徴
- **ブラウザ内完結**: 録音・読み込み・音声解析（Web Worker）・スコア計算・1200×1500px PNGカード生成まで端末内で完結します。
- **外部送信なし**: 音声・名前・アイコン・結果をサーバーへ送信しません。`localStorage` 等にも保存しません。
- **静的配信のみ**: Cloudflare Pages（推奨）または GitHub Pages に静的ファイルだけで公開できます。Pages Functions / Workers / KV / D1 / R2 は使用しません。
- **ランタイム依存ゼロ**: 純 TypeScript + Web標準 API（Vite / TypeScript / Vitest は開発・テスト時のみ）。

## 開発・テスト・ビルド

```bash
npm install
npm run dev        # ローカル開発サーバー
npm test           # 単体テスト（Vitest）
npm run typecheck  # 型チェック（tsc --noEmit）
npm run build      # 本番ビルド（dist/ に静的成果物を出力）
npm run preview    # ビルド成果物のローカル確認
```

## 判定バージョン
- `scoring_version: 0.1.0`（設定: [`src/config/scoring-v0.1.0.ts`](./src/config/scoring-v0.1.0.ts)）
- **女性らしさ成分**（女性共鳴 45% + 柔らかさ 25% + 抑揚 30%）の計算には、音高（F0）を直接入れていません。

## 公開手順（Cloudflare Pages）
1. `npm test && npm run build` で `dist/` を生成
2. `dist/` に認証情報・参加者音声・不要なソースマップが含まれていないことを確認
3. Cloudflare Pages の静的プロジェクトとして `dist/` をデプロイ（Git連携 または 直接アップロード）
   - `dist/_headers` により CSP（`connect-src 'self'` 等）とキャッシュ制御が自動適用されます。
4. スマホ実機（iPhone Safari / Android Chrome）でマイク録音・解析・PNG保存を確認

## ライセンス / プライバシー
- 参加者音声をリポジトリへコミットしないでください（`.gitignore` で音声拡張子を除外済み）。
