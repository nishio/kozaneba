# CLAUDE.md

このファイルは、Claude Code (claude.ai/code) がこのリポジトリで作業する際のガイダンスを提供します。

## プロジェクト概要

Kozanebaは思考整理のためのデジタル付箋紙ツールです。ユーザーは「kozane（小片）」と呼ばれる付箋を作成し、それらをドラッグ＆ドロップで配置したり、グループ化したり、矢印で接続したりできます。

- **技術スタック**: React 17, TypeScript, Firebase (Firestore, Auth), Material-UI
- **状態管理**: ReactN（Reactのグローバルステート管理ライブラリ）
- **デプロイ**: Netlify
- **型チェック**: runtypes（ランタイム型検証）

## 開発コマンド

### フロントエンド（メインアプリ）
```bash
# 開発サーバーを起動（ポート3000）
npm start

# プロダクションビルド
npm run build

# テストを実行
npm test
```

### Firebase Emulator
```bash
# Firebase Emulatorを起動（Firestore: 8080, Auth: 9099, Functions: 5001）
firebase emulators:start
```

### Cypress E2Eテスト
```bash
# Cypressテストを実行（http://localhost:3000が起動している必要あり）
npx cypress open
```

### Firebase Functions
```bash
cd functions
yarn build    # TypeScriptをビルド
yarn deploy   # Functionsをデプロイ
```

### Python API（kozaneba.py）
```bash
cd python
python kozaneba.py  # Kozanebaデータ構造を操作するためのPython API
```

## アーキテクチャ

### グローバル状態管理（ReactN）

アプリ全体の状態は `src/Global/initializeGlobalState.ts` で定義された `INITIAL_GLOBAL_STATE` で管理されます。

**重要な状態:**
- `itemStore: { [id: string]: TItem }` - すべてのアイテム（kozane、グループ、Gyazo画像、Scrapboxリンク）のマップ
- `drawOrder: TItemId[]` - トップレベルに表示されるアイテムのID配列（描画順序）
- `selected_items: TItemId[]` - 現在選択されているアイテムのID配列
- `annotations: TAnnotation[]` - アイテム間の矢印や線
- `scale, trans_x, trans_y` - キャンバスのズーム・パン状態
- `user: TUser` - Firebase認証ユーザー情報
- `cloud_ba: string` - 現在開いているFirestoreドキュメントID

状態の更新には `updateGlobal()` (immerベース)または `setGlobal()` を使用します。

### データ構造：TItem型システム

`src/Global/TItem.ts` で定義された4種類のアイテムがあります：

1. **TKozaneItem** (`type: "kozane"`) - テキスト付箋
2. **TGroupItem** (`type: "group"`) - 子アイテムを含むグループ
3. **TScrapboxItem** (`type: "scrapbox"`) - Scrapboxページへのリンク
4. **TGyazoItem** (`type: "gyazo"`) - Gyazo画像

すべてのアイテムは `position: [x, y]`, `id: string`, `scale: number` を持ちます。

### ディレクトリ構造とモジュールの役割

- **`src/API/`** - ユーザースクリプト用の公開API（`add_kozane`, `add_arrow`, `get_selected_ids`など）
- **`src/App/`** - ルーティングとメインアプリコンポーネント（URLハッシュベース）
  - `#blank` - テスト用空白キャンバス
  - `#edit=<ba_id>` - 既存のbaを編集
  - `#new` - 新規baを作成
- **`src/Canvas/`** - アイテムのレンダリングとキャンバス描画
- **`src/Cloud/`** - Firestore連携、保存・読み込み処理
  - `FirestoreIO.ts` - Firestoreとの同期ロジック
  - `save.ts` - 状態をFirestoreに保存
  - `set_up_read_subscription.tsx` - リアルタイム同期の購読設定
- **`src/Event/`** - マウスイベント処理、ドラッグ＆ドロップロジック
  - `mouseEventMamager.ts` - グローバルマウスイベント管理
  - `drag_drop_*.ts` - アイテムとグループへのドラッグ＆ドロップ
  - `onKozaneMouseDown.ts`, `onGroupMouseDown.ts` - アイテムごとのマウスハンドラ
- **`src/Global/`** - 型定義とグローバル状態
- **`src/Group/`** - グループの作成・操作
- **`src/Kozane/`** - Kozaneアイテムのコンポーネント
- **`src/Menu/`** - コンテキストメニュー（コピー、削除、グループ化など）
- **`src/Physics/`** - アイテムの物理シミュレーション（反発、ピン留め）
- **`src/dimension/`** - 座標変換、境界ボックス計算（ワールド座標⇔スクリーン座標）
- **`src/Dialog/`** - UIダイアログ（チュートリアル、サインイン、設定など）

### Firebaseデータモデル

**Firestoreコレクション:**
- `ba` - 各baのデータ（`itemStore`, `drawOrder`, `annotations`, `title`, `writers`, `anyone_writable`など。許されるフィールドは `firestore.rules` の `valid_shape()`）。Kozanebaが使うのはこのコレクションだけ
- `map`, `key_to_map` - 前身のRegroup（https://regroup.netlify.app/ 、repo nishio/regroup）のデータ。同じFirebase projectを使っている。`map` が場の本体、`key_to_map` が共有URL `#/key=<id>` から `mapname` への対応。`firestore.rules` はdoc単位のgetだけを許す（Regroupの共有URLを開けるように。#107）。`src/Cloud/FirestoreIO.ts` の `create_new_map` はこの2つに書き込むが、呼び出し元はなく、rulesでも書き込みは拒否される

**認証:** Firebase Authenticationを使用。匿名ログインとGoogle認証をサポート。

**権限管理:**
- `writers: string[]` - 編集可能なユーザーUID配列
- `anyone_writable: boolean` - 誰でも編集可能かどうか

### 同時編集の想定

現状の同時編集は、1人の人がタブレットとPCの両方で同じ場を開いて見るような使い方を想定したもので、複数の人が同じ場を同時に編集することは想定していない（nishio が仕様として決めた、2026-12-05。README にも同じ文）。保存の楽観ロック（`verification/lean-save-lock`）と線の参照（`verification/lean-annotation-ref`）は、この想定の中で手元の編集を黙って失わないためのもの。

きっかけは、盲検のモデル検査が出した線の編集の 3 件（開いている線の端の小札を別の端末が消す、同じ 2 点の線が 2 本あって開いていない方を消す、同じ 2 点の線を 1 回の保存で消して引き直す）。どれも、別の端末で本当に並行して削除する場面でしか起きず、この想定の外として対処の優先度を低くした。

### 座標系

- **ワールド座標**: アイテムの実際の配置位置（`position: [x, y]`）
- **スクリーン座標**: ブラウザ上のピクセル座標
- 変換関数: `world_to_screen()`, `screen_to_world()` (`src/dimension/world_to_screen.ts`)

### カスタムスタイリング

アイテムには `custom.style: CSSProperties` を設定可能。これにより背景色、枠線、透明度などをカスタマイズできます。

## テスト

### E2Eテスト（Cypress）

- `cypress/e2e/` にテストファイルを配置
- `cy.visit("/#blank")` でテスト用の空白キャンバスを開く
- Fixtureは `cypress/fixtures/` に配置（JSONデータ）

### 単体テスト

- `src/**/*.test.tsx` に配置
- React Testing Libraryを使用

## Annotation（辺）機能

### ラベル表示

辺にテキストラベルを付けることができます：
- `TAnnotation.label` - 辺のラベルテキスト（optional、トップレベル。`custom` の中ではない）
- ラベルは辺の中点に `AnnotationLabel` で表示され、半透明の背景で囲まれます
- 複数行のラベルもサポート（改行で区切る）

### 辺の編集

辺に沿って透明な当たり判定用の線（`line-label-hit-*`）があり、操作はそこで受けます。当たり判定の線はこざねの下の SVG 層（`annotation-hit-layer`）に、見える線はこざねの上の層（`annotation-layer`）に描きます（`AnnotationLayer` が items を挟む）。こざね・グループと重なる所では押下がこざね側に行くので、線がこざねの drag を妨げません。線の上での左押下は #canvas に伝わって選択矩形を始めますが、#canvas は pointer を capture しません（`onCanvasMouseDown` の `data-line-hit` 判定。capture するとダブルクリック・右クリックが線に届かない）。左以外のボタンは線で止めます：
- **ダブルクリック**: その場でラベルを1行編集（`editing_line_label`、Enterで確定・Escで取消・空にすると削除）。ラベルが複数行なら1行の editor では改行が消えるので、代わりに `EditAnnotationDialog` を開く
- **右クリック**: `clicked_annotation` を設定して `EditAnnotationDialog` を開く

編集中の線は配列の index ではなく `TAnnotationRef`（items と、同じ items の線のうち何番目か・何本あったか。`src/utils/annotation_ref.ts`）で指し、描画のたびに `resolve_annotation_ref` で引き直します。他のクライアントの保存で index がずれても同じ線を編集し、線が消えたら、または同じ items の線（同じ 2 点を結ぶ線と矢印など）の本数が変わったら、別の線を編集しないようにダイアログ・editor を閉じます（`verification/lean-annotation-ref`）。

`EditAnnotationDialog` で編集できるもの：
- ラベルテキスト（複数行可）
- 線の太さ（`stroke_width`）
- 透明度（`opacity`）
- 矢印サイズ（`arrow_head_size`、矢印がある時のみ）
- 矢印の向きを反転（`heads` だけを反転。items は変えない。向きのない線では押せない）
- 接続先アイテムの表示
- 辺の削除

## 注意事項

- **状態の不変性**: `updateGlobal()` はimmerを使用するため、直接ミューテート可能。`setGlobal()` は新しいオブジェクトを渡す必要あり。
- **アイテムID**: `create_new_itemid()` で一意なIDを生成。タイムスタンプベース。
- **TypeScriptの厳格モード**: `noUncheckedIndexedAccess: true` が有効なため、配列・オブジェクトアクセス時は必ず存在チェックが必要。
- **ユーザースクリプトAPI**: `src/API/` の関数は `(window as any).API` でブラウザから直接呼び出し可能。ユーザーがカスタムスクリプトを作成するための公開API。
