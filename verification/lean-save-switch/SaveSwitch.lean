import SaveSwitch.Model
namespace SaveSwitch

/-- 構成。同じ構成を修正前（fix = false、3ffb7b1）と修正後（fix = true、7149548）で調べる。 -/
def scenarios : List Cfg := [
  { name := "S1 コピーを作る（エラー・他の端末なし、改名あり、作成中も編集できる）", copies := 1, maxEdits := 3,
    renames := true, strongB2 := true },
  { name := "S1a S1 で、作成中は編集しない", copies := 1, maxEdits := 3, renames := true, strongB2 := true,
    editsDuringCreation := false },
  { name := "S1s S1a で、B の最初の通知が自分の保存の応答より遅れて届きうる", copies := 1, maxEdits := 3,
    renames := true, strongB2 := true, editsDuringCreation := false, staleFirst := true },
  { name := "S2 コピーを作る＋一時的なエラー 1 回＋他の端末が A に 1 回書く", copies := 1, maxEdits := 3,
    transient := 1, otherEdits := 1 },
  { name := "S2a S2 で、作成中は編集しない", copies := 1, maxEdits := 3, transient := 1, otherEdits := 1,
    editsDuringCreation := false },
  { name := "S3 コピーを作る＋恒久的なエラー 1 回（自動バックアップ無効、作成中は編集しない）", copies := 1,
    maxEdits := 3, permanent := 1, editsDuringCreation := false },
  { name := "S3b S3 で自動バックアップ有効", copies := 1, maxEdits := 3, permanent := 1, backups := true,
    editsDuringCreation := false },
  { name := "S4 書ける人を限った A で、再試行待ちにサインアウトし、同じアカウントで戻る（他の端末 1 回）",
    maxEdits := 3, transient := 1, otherEdits := 1, signOuts := 1 },
  { name := "S5 クラウドに無い盤面をクラウドに保存（改名あり）", start := 0, initials := 1, maxEdits := 3,
    renames := true },
  { name := "S6 誰でも書ける A を未ログインで編集し、コピーかサインイン（他の端末 1 回）", aAnyone := true,
    loggedIn := false, copies := 1, maxEdits := 3, otherEdits := 1, editsDuringCreation := false },
  { name := "S7 開発用メニューからダイアログを開く（書ける人を限った A、サインアウトあり）", devOpens := 1,
    signOuts := 1, maxEdits := 3 },
  { name := "S8 コピーを作る＋サインアウト＋一時的なエラー（他の端末 1 回、作成中は編集しない）", copies := 1,
    maxEdits := 3, transient := 1, otherEdits := 1, signOuts := 1, editsDuringCreation := false },
  { name := "S9 保存は書けたのに一時的なエラーが返る（盤面 1 つ）", maxEdits := 3, lostAcks := 1 },
  { name := "S9c S9 でコピーも作る（他の端末 1 回、作成中は編集しない）", copies := 1, maxEdits := 3, lostAcks := 1,
    otherEdits := 1, editsDuringCreation := false },
  { name := "S9m S9 で、修正後から一時的なエラーの直しを外した変異（Quint が見つけた理由の無い競合が出るはず）",
    maxEdits := 3, lostAcks := 1, mutForgetOwnOnTransient := true },
  { name := "S2b S2a に仕様の別案（自動バックアップが無効なら、盤面を移るときの控えも残さない）を足す", copies := 1,
    maxEdits := 3, transient := 1, otherEdits := 1, editsDuringCreation := false, optStrictBackupOff := true },
  { name := "S3x S3 に仕様の別案を足す", copies := 1, maxEdits := 3, permanent := 1, editsDuringCreation := false,
    optStrictBackupOff := true },
  { name := "L2 S2a を編集 4 回・他の端末 2 回に広げる", copies := 1, maxEdits := 4, transient := 1, otherEdits := 2,
    editsDuringCreation := false },
  { name := "L4 S4 を編集 4 回・他の端末 2 回に広げる", maxEdits := 4, transient := 1, otherEdits := 2, signOuts := 1 },
  { name := "L6 S6 を編集 4 回に広げ、作成中の編集も許す", aAnyone := true, loggedIn := false, copies := 1,
    maxEdits := 4, otherEdits := 1 }
]

/-- 期待する結果（修正前, 修正後）。崩れた性質の組がこれと違えば `check` は 1 で終わる。 -/
def expected : List (String × List String × List String) := [
  ("S1", ["P3", "P5", "P2", "PB2s", "P7", "P1", "P4"], []),
  ("S1a", ["PB2s", "P2", "P7", "P1", "P3", "P4"], []),
  ("S1s", ["PB2s", "P7", "P2", "P1", "P3", "P4"], []),
  ("S2", ["P7", "P3", "P2", "P6", "PB2", "P1", "P4"], ["P7", "P6"]),
  ("S2a", ["P7", "P6", "PB2", "P2", "P1", "P3", "P4"], ["P7", "P6"]),
  ("S3", ["P2", "P7", "P1", "P3", "P4"], []),
  ("S3b", ["P2", "P7", "P1", "P3", "P4"], []),
  ("S4", ["P7", "PB3", "P4", "P6", "P2", "P3", "PB2", "P1"], ["P7", "P6"]),
  ("S5", ["P5", "P7"], []),
  ("S6", ["P7", "P2", "P1", "P3", "P4"], ["P7"]),
  ("S7", ["PB3", "P3", "P2", "P7", "P1", "P4"], []),
  ("S8", ["P7", "PB3", "P4", "P6", "PB2", "P2", "P3", "P1"], ["P7", "PB2", "P6"]),
  ("S9", ["P6"], ["P6"]),
  ("S9c", ["P7", "P6", "P2", "P1", "P3", "P4"], ["P7", "P6"]),
  ("S9m", ["P6"], ["P7", "P2", "P6"]),
  ("S2b", ["P7", "P6", "PB2", "P2", "P1", "P3", "P4"], ["P7", "PB2", "P6"]),
  ("S3x", ["P2", "P7", "P1", "P3", "P4"], ["PB2"]),
  ("L2", ["P7", "P6", "PB2", "P2", "P1", "P3", "P4"], ["P7", "P6"]),
  ("L4", ["P7", "PB3", "P4", "P6", "P2", "P3", "PB2", "P1"], ["P7", "P6"]),
  ("L6", ["P7", "P3", "P2", "P1", "P4"], ["P7"])
]

def tag (c : Cfg) : String := (c.name.splitOn " ").head!

def sameSet (a b : List String) : Bool := a.all (b.contains ·) && b.all (a.contains ·)

def showRun (cfg : Cfg) : IO (List String) := do
  let t0 ← IO.monoMsNow
  let (n, complete, found) := explore cfg
  let t1 ← IO.monoMsNow
  let kinds := found.map (·.kind)
  let side := if cfg.fix then "修正後" else "修正前"
  IO.println s!"\n■ {cfg.name} / {side}: 状態 {n} 個{if complete then "（全部）" else "（上限で打ち切り）"}、{t1 - t0} ms、崩れた性質 {kinds}"
  for f in found do
    IO.println s!"  {f.detail}"
    for (l, k) in f.trace.zipIdx do IO.println s!"    {k+1}. {l}"
  return kinds

/-- 引数なし: S で始まる構成。`all`: L も含めて全部。ほかは構成の頭の名前（S1 など）。 -/
def run (args : List String) : IO UInt32 := do
  let pick := scenarios.filter fun c =>
    if args.isEmpty then (tag c).startsWith "S"
    else args.contains "all" || args.contains (tag c)
  let mut rows : List String := []
  let mut bad := false
  for cfg in pick do
    let m ← showRun cfg
    let f ← showRun { cfg with fix := true }
    let ok := match expected.find? (·.1 == tag cfg) with
      | some (_, em, ef) => sameSet m em && sameSet f ef
      | none => false
    if !ok then bad := true
    rows := rows ++ [s!"| {cfg.name} | {m} | {f} |{if ok then "" else " !! 期待と違う"}"]
  IO.println "\n| 構成 | 修正前（3ffb7b1） | 修正後（7149548） |\n|---|---|---|"
  for r in rows do IO.println r
  return if bad then 1 else 0

end SaveSwitch
