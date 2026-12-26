import SaveLock.Board
import Std.Data.HashMap
/-!
# 保存の楽観ロック（#98）のモデル検査

本体 `nishio/kozaneba` の 4ff6400 を写した。2 つのクライアント（端末・タブ）が同じ ba を
編集・保存し、互いの保存を snapshot で受け取る。すべての手順の並び（interleaving）を
幅優先で調べ、性質が崩れる最短の手順を出す。

写したもの:
* `mark_local_changed`：`is_local_change = true`、`last_updated = Date.now()`。内容は「編集の集合」で表す。
* `LocalChangeWatcher`：`is_local_change` なら false にして `save()`。
* `save()`（src/Cloud/save.ts）：ログインしていなければ dialog を出して戻る。`save_conflict` なら書かない。
  そうでなければ `note_own_write(version)`、`begin_write`、transaction を出す。
* transaction（`write_if_not_changed`）：サーバの版が `may_overwrite`（base か own）でなければ conflict、
  own でかつ自分の版より大きければ書かずに終わる（順序が入れ替わった古い保存）、それ以外は書く。
  Firestore の transaction は、読んだ doc が変わると関数ごとやり直すので、「commit の時点で
  クライアントの今の base / own を見て、原子的に判定して書く」1 手として写す。
* 完了（then / catch）：`end_write`。成功で、版が今の `last_updated` と同じなら done。
  conflict → `save_conflict`。一時的なエラー → retry。それ以外のエラー → `save_error`。
* snapshot（src/Cloud/set_up_read_subscription.tsx）：版が今の `last_updated` と同じなら base を更新、
  own なら無視、保存していない変更（`is_local_change`・書き込み中・retry 待ち・`save_error`・conflict）が
  あれば conflict、なければサーバの版に置き換える。snapshot は順に届き、途中を飛ばしてよい。
* `SaveErrorAlert` を閉じる：`save_error = ""`。
* conflict で「再読み込み」：サーバの版を開き直す（そのタブの書き込み中の保存は捨てる）。

性質:
* P1（サーバで上書きして失う）：書き込むとき、サーバにあった編集がすべて書く内容に含まれる。
* P2（手元で置き換えて失う）：snapshot で置き換えるとき、手元の編集がすべてサーバの版に含まれる。
* P3（保存済みと表示して失う）：done にするとき、手元の編集がサーバに載っているか、まだ保存が続く。
* P4（黙って保存されない）：どの状態でも、手元にサーバに無い編集があるなら、保存か印
  （`is_local_change`・書き込み中・retry・`save_error`・conflict・届いていない snapshot）が残っている。
-/
namespace SaveLock

def ins (x : Nat) : List Nat → List Nat
  | [] => [x]
  | y :: ys => if x < y then x :: y :: ys else if x == y then y :: ys else y :: ins x ys

def sub (a b : List Nat) : Bool := a.all (b.contains ·)

structure Txn where
  c : Nat
  v : Nat
  d : List Nat
  /-- 自分の新しい保存で内容がすでに確定した要求には、遅い読み取り・失敗が届いても反応しない。 -/
  pending : Bool := true
  /-- 0 未実行、1 書いた、2 書かずに終わった、3 conflict、4 一時的なエラー、5 恒久的なエラー -/
  st : Nat
  /-- 実行した直後のサーバの内容 -/
  after : List Nat
deriving BEq, Hashable, Repr, Inhabited

structure Client where
  C : List Nat
  L : Nat
  base : Option Nat
  own : List Nat
  /-- 内容を照合する構成でだけ持つ、取り込んだ版の内容と送信した版の内容。 -/
  baseData : List Nat := []
  ownData : List (Nat × List Nat) := []
  baseIsOwn : Bool := false
  inflight : Nat
  localChange : Bool
  conflict : Bool
  saveError : Bool
  retry : Bool
  loggedIn : Bool
  /-- このクライアントの時計の最後の値 -/
  clk : Nat
  q : List (Nat × List Nat)
deriving BEq, Hashable, Repr, Inhabited

structure St where
  sv : Nat
  S : List Nat
  cs : List Client
  txns : List Txn
  nextEdit : Nat
  clock : Nat
  transient : Nat
  permanent : Nat
  reloads : Nat
deriving BEq, Hashable, Repr, Inhabited

structure Cfg where
  name : String
  /-- 0: 全体で一意に増える時計、1: クライアントごとに増える（クライアント間で同じ値がありうる）、2: 任意（戻りうる）、
      3: クライアントごとに増え、クライアント間で重ならない（大小の順は端末どうしでばらばら）、
      4: 現在の手元の版から増える。端末をまたぐと同じ値になりうる -/
  clockMode : Nat := 0
  K : Nat := 4
  maxEdits : Nat := 3
  transient : Nat := 0
  permanent : Nat := 0
  dismiss : Bool := false
  loggedOut1 : Bool := false
  reloads : Nat := 1
  mutAlwaysAdopt : Bool := false
  mutAlwaysOverwrite : Bool := false
  mutNoSkip : Bool := false
  mutNoOwnAck : Bool := false
  /-- 修正案 1: transaction で、サーバが自分の同じ版なら書かない（`>` を `>=` に） -/
  fixSkipEq : Bool := false
  /-- 修正案 2: エラーの表示を閉じても「保存できていない」印は残す -/
  fixKeepError : Bool := false
  /-- 修正案 3: ログインしていなければ、watcher は `is_local_change` を下ろさない -/
  fixWatcherLogin : Bool := false
  /-- ログインしていないクライアントが、途中でログインできる -/
  canLogin : Bool := false
  /-- 書き込みが失敗して再試行待ちになった後にログアウトできる。 -/
  logoutDuringRetry : Bool := false
  /-- 未ログインで再試行が発火したら、未送信の印を watcher に戻す。 -/
  fixRetryLogin : Bool := false
  /-- 版が同じでも、取り込んだ内容・送信した内容と異なれば別の保存として扱う。 -/
  checkContents : Bool := false
  /-- 自分の保存確定で、それに含まれる古い要求と、現在の編集の再試行を終える。 -/
  settleWrites : Bool := false

def freshClient (S : List Nat) (sv : Nat) (logged : Bool) (checkContents : Bool := false) : Client :=
  { C := S, L := sv, base := some sv, baseData := if checkContents then S else [],
    own := [], inflight := 0, localChange := false,
    conflict := false, saveError := false, retry := false, loggedIn := logged, clk := sv, q := [] }

def init (cfg : Cfg) : St :=
  { sv := 0, S := [], cs := [freshClient [] 0 true, freshClient [] 0 !cfg.loggedOut1],
    txns := [], nextEdit := 1, clock := 0, transient := cfg.transient, permanent := cfg.permanent,
    reloads := cfg.reloads }

def setC (s : St) (i : Nat) (c : Client) : St := { s with cs := s.cs.set i c }

/-- `save()` -/
def save (cfg : Cfg) (s : St) (i : Nat) : St :=
  let c := s.cs[i]!
  if !c.loggedIn then s
  else if c.conflict then s
  else
    let docs := if cfg.checkContents then (c.L, c.C) :: c.ownData else []
    let versions := if cfg.checkContents then [] else ins c.L c.own
    let s := setC s i { c with own := versions, ownData := docs, inflight := c.inflight + 1 }
    { s with txns := s.txns ++ [{ c := i, v := c.L, d := c.C, st := 0, after := [] }] }

def unsaved (c : Client) : Bool :=
  c.localChange || c.inflight > 0 || c.retry || c.saveError || c.conflict

abbrev Step := String × St × Option String

def edits (cfg : Cfg) (s : St) (i : Nat) : List Step :=
  if s.nextEdit > cfg.maxEdits then [] else
  let c := s.cs[i]!
  let vers : List Nat := match cfg.clockMode with
    | 0 => [s.clock + 1]
    | 1 => (List.range (cfg.K + 1)).filter (· > c.clk)
    | 4 => (List.range (cfg.K + 1)).filter (· > c.L)
    | 3 => (List.range (cfg.K + 1)).filter (fun v => v > c.clk && v % s.cs.length == i % s.cs.length)
    | _ => (List.range (cfg.K + 1)).filter (· ≥ 1)
  vers.map fun v =>
    (s!"c{i}: 編集 e{s.nextEdit}（last_updated={v}）",
     { setC s i { c with C := ins s.nextEdit c.C, L := v, localChange := true, clk := max c.clk v }
       with nextEdit := s.nextEdit + 1, clock := max s.clock v }, none)

def watch (cfg : Cfg) (s : St) (i : Nat) : List Step :=
  let c := s.cs[i]!
  if !c.localChange then [] else
  if cfg.fixWatcherLogin && !c.loggedIn then [] else
  let s := setC s i { c with localChange := false }
  let label := if !c.loggedIn then s!"c{i}: watcher → save()（ログインしていないので dialog だけ）"
    else if c.conflict then s!"c{i}: watcher → save()（conflict 中なので書かない）"
    else s!"c{i}: watcher → save() v={c.L} 内容={c.C}"
  [(label, save cfg s i, none)]

def matchesBase (cfg : Cfg) (c : Client) (v : Nat) (D : List Nat) : Bool :=
  c.base == some v && (!cfg.checkContents || c.baseData == D)

def matchesOwn (cfg : Cfg) (c : Client) (v : Nat) (D : List Nat) : Bool :=
  if cfg.checkContents then c.ownData.contains (v, D) || (c.baseIsOwn && matchesBase cfg c v D)
  else c.own.contains v

/-- 通知または書き込み成功で確定した、このタブの文書。同じ版は内容まで照合する。 -/
def confirmWrites (s : St) (i v : Nat) (d : List Nat) : St :=
  let txns := s.txns.map fun t =>
    if t.c == i && (t.v < v || (t.v == v && t.d == d)) then { t with pending := false }
    else t
  let c := s.cs[i]!
  { setC s i { c with inflight := txns.countP (fun t => t.c == i && t.pending) } with txns }

def runTxn (cfg : Cfg) (s : St) (j : Nat) : List Step :=
  let t := s.txns[j]!
  if t.st != 0 then [] else
  let c := s.cs[t.c]!
  let setT (s : St) (t' : Txn) : St := { s with txns := s.txns.set j t' }
  let errs : List Step :=
    (if s.transient > 0 then
      [(s!"c{t.c} の保存 v={t.v}: 一時的なエラー", { setT s { t with st := 4 } with transient := s.transient - 1 }, none)]
     else []) ++
    (if s.permanent > 0 then
      [(s!"c{t.c} の保存 v={t.v}: 恒久的なエラー", { setT s { t with st := 5 } with permanent := s.permanent - 1 }, none)]
     else [])
  let own := matchesOwn cfg c s.sv s.S
  let may := cfg.mutAlwaysOverwrite || matchesBase cfg c s.sv s.S || own
  let main : Step :=
    if !t.pending then
      (s!"c{t.c} の保存 v={t.v}: すでに確定したので書かない", setT s { t with st := 2, after := s.S }, none)
    else if !may then (s!"c{t.c} の保存 v={t.v}: サーバは {s.sv} → conflict", setT s { t with st := 3 }, none)
    else if !cfg.mutNoSkip && own && (s.sv > t.v || (cfg.fixSkipEq && s.sv == t.v)) then
      if cfg.checkContents && t.v == s.sv && t.d != s.S then
        (s!"c{t.c} の保存 v={t.v}: 同じ版の別内容 → conflict", setT s { t with st := 3 }, none)
      else
        (s!"c{t.c} の保存 v={t.v}: サーバは自分の同じ版か新しい版 {s.sv} → 書かない", setT s { t with st := 2, after := s.S }, none)
    else
      let viol := if sub s.S t.d then none
        else some s!"P1 サーバで上書きして失う: サーバの {s.S}（v={s.sv}）を c{t.c} の {t.d}（v={t.v}）で上書き"
      let s' := setT s { t with st := 1, after := t.d }
      let s' := { s' with sv := t.v, S := t.d, cs := s'.cs.map fun cl => { cl with q := cl.q ++ [(t.v, t.d)] } }
      (s!"c{t.c} の保存 v={t.v}: サーバ {s.sv} に書く 内容={t.d}", s', viol)
  main :: errs

def finishTxn (cfg : Cfg) (s : St) (j : Nat) : List Step :=
  let t := s.txns[j]!
  if t.st == 0 then [] else
  let s0 := { s with txns := s.txns.eraseIdx j }
  let c := s.cs[t.c]!
  let docs := if cfg.checkContents && t.st != 1 then c.ownData.erase (t.v, t.d) else c.ownData
  let s0 := setC s0 t.c { c with inflight := if t.pending then c.inflight - 1 else c.inflight, ownData := docs }
  let s0 := if cfg.settleWrites && t.pending && t.st == 1 then confirmWrites s0 t.c t.v t.d else s0
  let c := s0.cs[t.c]!
  if !t.pending && t.st ≥ 3 then
    [(s!"c{t.c} の保存 v={t.v}: 確定済みの要求の失敗を無視", s0, none)] else
  match t.st with
  | 1 | 2 =>
    if t.v == c.L && (!cfg.checkContents || (!c.conflict && t.d == c.C)) then
      let c' := { c with saveError := false, retry := c.retry && !cfg.settleWrites }
      let viol := if sub c.C t.after || c'.localChange || c'.inflight > 0 || c'.retry then none
        else some s!"P3 保存済みと表示して失う: c{t.c} の手元 {c.C} のうち、サーバ {t.after} に無いものがあるのに done"
      [(s!"c{t.c} の保存 v={t.v} が完了 → done", setC s0 t.c c', viol)]
    else [(s!"c{t.c} の保存 v={t.v} が完了（新しい編集があるので done にしない）", setC s0 t.c c, none)]
  | 3 => [(s!"c{t.c} の保存 v={t.v} が conflict で終わる", setC s0 t.c { c with conflict := true }, none)]
  | 4 => [(s!"c{t.c} の保存 v={t.v} が一時的なエラーで終わる → retry 待ち", setC s0 t.c { c with retry := true }, none)]
  | _ => [(s!"c{t.c} の保存 v={t.v} が失敗 → save_error", setC s0 t.c { c with saveError := true }, none)]

def deliver (cfg : Cfg) (s : St) (i : Nat) : List Step :=
  let c := s.cs[i]!
  (List.range c.q.length).map fun k =>
    let (v, D) := c.q[k]!
    let c := { c with q := c.q.drop (k + 1) }
    let own := matchesOwn cfg c v D
    let base := matchesBase cfg c v D
    if cfg.checkContents && (own || (base && (v == c.L || unsaved c))) then
      let current := v == c.L && ((!own && !unsaved c) || c.C == D)
      let s := if cfg.settleWrites && own then confirmWrites s i v D else s
      let c := if own then
        { c with base := some v, baseData := D, baseIsOwn := true, ownData := c.ownData.filter (·.1 > v),
                 inflight := s.cs[i]!.inflight }
        else c
      if current then
        let viol := if sub c.C D || c.localChange || c.inflight > 0 || c.retry then none
          else some s!"P3 確定通知で保存済みと表示して失う: c{i} の手元 {c.C}、通知 {D}"
        (s!"c{i}: snapshot v={v}（今の内容が確定 → done）", setC s i c, viol)
      else (s!"c{i}: snapshot v={v}（既知の内容、今の編集は未確認）", setC s i c, none)
    else if !cfg.checkContents && v == c.L then
      (s!"c{i}: snapshot v={v}（今の版と同じ）", setC s i { c with base := some v }, none)
    else if !cfg.mutNoOwnAck && own then (s!"c{i}: snapshot v={v}（自分の古い保存）", setC s i c, none)
    else if !cfg.mutAlwaysAdopt && unsaved c then
      (s!"c{i}: snapshot v={v}（保存していない変更があるので conflict）", setC s i { c with conflict := true }, none)
    else
      let viol := if sub c.C D then none
        else some s!"P2 手元で置き換えて失う: c{i} の手元 {c.C} を、サーバの版 {D}（v={v}）で置き換えた"
      let c := { c with C := D, L := v, base := some v }
      let c := if cfg.checkContents then { c with baseData := D, baseIsOwn := false, ownData := [] } else c
      (s!"c{i}: snapshot v={v} → サーバの版 {D} に置き換える", setC s i c, viol)

def others (cfg : Cfg) (s : St) (i : Nat) : List Step :=
  let c := s.cs[i]!
  (if c.retry then
    let pending := c.localChange || (cfg.fixRetryLogin && !c.loggedIn)
    [(s!"c{i}: retry → save()", save cfg (setC s i { c with retry := false, localChange := pending }) i, none)]
   else []) ++
  (if cfg.logoutDuringRetry && c.retry && c.loggedIn then
    [(s!"c{i}: 再試行待ちにログアウト", setC s i { c with loggedIn := false }, none)]
   else []) ++
  (if !c.loggedIn && cfg.canLogin then [(s!"c{i}: ログインする", setC s i { c with loggedIn := true }, none)] else []) ++
  (if cfg.dismiss && !cfg.fixKeepError && c.saveError then [(s!"c{i}: エラーの表示を閉じる", setC s i { c with saveError := false }, none)] else []) ++
  (if c.conflict && s.reloads > 0 then
    [(s!"c{i}: 再読み込み", { setC s i (freshClient s.S s.sv c.loggedIn cfg.checkContents) with
        txns := s.txns.filter (·.c != i), reloads := s.reloads - 1 }, none)] else [])

def steps (cfg : Cfg) (s : St) : List Step :=
  let per := (List.range s.cs.length).flatMap fun i =>
    edits cfg s i ++ watch cfg s i ++ deliver cfg s i ++ others cfg s i
  let tx := (List.range s.txns.length).flatMap fun j => runTxn cfg s j ++ finishTxn cfg s j
  per ++ tx

/-- P4：状態ごとに調べる -/
def p4 (s : St) : Option String :=
  let bad := (List.range s.cs.length).filter fun i =>
    let c := s.cs[i]!
    !sub c.C s.S && !unsaved c && c.q.isEmpty && !(s.txns.any (·.c == i))
  match bad.head? with
  | some i => some s!"P4 黙って保存されない: c{i} の手元 {s.cs[i]!.C} にサーバ {s.S} に無いものがあり、保存も印も残っていない"
  | none => none

structure Found where
  kind : String
  trace : List String
  detail : String

def traceOf (parent : Std.HashMap St (St × String)) (s : St) : List String := Id.run do
  let mut out : List String := []
  let mut cur := s
  for _ in [0:200] do
    match parent.get? cur with
    | some (p, l) => out := l :: out; cur := p
    | none => break
  return out

def explore (cfg : Cfg) (limit : Nat := 3000000) : Nat × List Found := Id.run do
  let s0 := init cfg
  let mut parent : Std.HashMap St (St × String) := {}
  let mut seen : Std.HashSet St := ({} : Std.HashSet St).insert s0
  let mut frontier : Array St := #[s0]
  let mut found : List Found := []
  let kindOf (v : String) := (v.splitOn " ").head!
  while frontier.size > 0 && seen.size < limit do
    let mut next : Array St := #[]
    for s in frontier do
      for (l, s', viol) in steps cfg s do
        let viol := viol.orElse fun _ => p4 s'
        -- 崩れた後も調べ続ける（崩れた先で、さらに別の性質が崩れる連鎖を見るため）
        if let some v := viol then
          if !(found.any (·.kind == kindOf v)) then
            found := found ++ [{ kind := kindOf v, trace := traceOf parent s ++ [l], detail := v }]
        if !seen.contains s' then
          seen := seen.insert s'
          parent := parent.insert s' (s, l)
          next := next.push s'
    frontier := next
  return (seen.size, found)

def configs : List (Cfg × List String) := [
  ({ name := "A. 時計は全体で一意に増える・エラーなし" }, []),
  ({ name := "B. A + 一時的なエラー 1 回", transient := 1 }, ["P2"]),
  ({ name := "B4. B で編集を 4 回まで", transient := 1, maxEdits := 4 }, ["P1", "P2"]),
  ({ name := "C. A + 恒久的なエラー 1 回（表示は閉じない）", permanent := 1 }, []),
  ({ name := "D. C + エラーの表示を閉じる", permanent := 1, dismiss := true }, ["P2", "P4"]),
  ({ name := "E. A + c1 がログインしていない（anyone_writable）、途中でログインできる", loggedOut1 := true, canLogin := true }, ["P2", "P4"]),
  ({ name := "F. 時計はクライアントごとに増える（端末どうしで同じ値がありうる）", clockMode := 1 }, ["P1"]),
  ({ name := "G. 時計が戻りうる・同じ値がありうる", clockMode := 2, K := 3 }, ["P1", "P3", "P4", "P2"]),
  ({ name := "B4'. B4 + 修正案 1", transient := 1, maxEdits := 4, fixSkipEq := true }, []),
  ({ name := "D'. D + 修正案 2", permanent := 1, dismiss := true, fixKeepError := true }, []),
  ({ name := "E'. E + 修正案 3", loggedOut1 := true, canLogin := true, fixWatcherLogin := true }, []),
  ({ name := "ALL'. 時計は一意・一時的と恒久的なエラー・表示を閉じる・未ログインからログイン、と修正案 1〜3 すべて",
      transient := 1, permanent := 1, dismiss := true, loggedOut1 := true, canLogin := true,
      fixSkipEq := true, fixKeepError := true, fixWatcherLogin := true }, []),
  ({ name := "H. 時計はクライアントごとに増え、端末どうしで重ならない（大小はばらばら）・エラーと未ログインのすべて + 修正案 1〜3（#141 の後のコード）",
      clockMode := 3, K := 7, transient := 1, permanent := 1, dismiss := true, loggedOut1 := true, canLogin := true,
      fixSkipEq := true, fixKeepError := true, fixWatcherLogin := true }, []),
  ({ name := "再試行待ちにログアウト（修正前）", transient := 1, maxEdits := 2, reloads := 0,
      logoutDuringRetry := true, canLogin := true, fixSkipEq := true, fixWatcherLogin := true }, ["P2", "P4"]),
  ({ name := "再試行待ちにログアウト（未送信の印を戻す）", transient := 1, maxEdits := 2, reloads := 0,
      logoutDuringRetry := true, canLogin := true, fixSkipEq := true, fixWatcherLogin := true,
      fixRetryLogin := true }, []),
  ({ name := "端末間で版が重なる（版だけを照合）", clockMode := 4, K := 3, reloads := 0,
      fixSkipEq := true }, ["P1", "P3"]),
  ({ name := "端末間で版が重なる（版と内容を照合）", clockMode := 4, K := 3, reloads := 0,
      fixSkipEq := true, checkContents := true }, []),
  ({ name := "新しい保存の確定後に古い応答が届く（版の衝突あり）", clockMode := 4, K := 3, reloads := 0,
      fixSkipEq := true, checkContents := true, settleWrites := true }, []),
  ({ name := "再試行と再ログインの前後で保存が確定する", transient := 1, maxEdits := 3, reloads := 0,
      logoutDuringRetry := true, canLogin := true, fixWatcherLogin := true, fixRetryLogin := true,
      fixSkipEq := true, checkContents := true, settleWrites := true }, []),
  ({ name := "M1. 変異: snapshot を常に採用", mutAlwaysAdopt := true }, ["P2", "P1"]),
  ({ name := "M2. 変異: may_overwrite を常に true", mutAlwaysOverwrite := true }, ["P1"]),
  ({ name := "M3. 変異: 自分の古い保存の ack を見分けない", mutNoOwnAck := true }, ["P2"])
]

def run : IO UInt32 := do
  let mut bad := false
  for (cfg, expected) in configs do
    let (n, found) := explore cfg
    let kinds := found.map (·.kind)
    IO.println s!"\n■ {cfg.name}: 状態 {n} 個、崩れた性質 {kinds}（期待 {expected}）"
    for f in found do
      IO.println s!"  {f.detail}"
      for (l, k) in f.trace.zipIdx do IO.println s!"    {k+1}. {l}"
    let missing := expected.filter (!kinds.contains ·)
    -- 崩れる想定の構成では、期待した性質が崩れていれば、連鎖で他も崩れてよい
    let extra := if expected.isEmpty then kinds else []
    if !missing.isEmpty || !extra.isEmpty then
      IO.println s!"  !! 期待と違う: 足りない {missing}、余計 {extra}"
      bad := true
  return if bad then 1 else 0

end SaveLock
