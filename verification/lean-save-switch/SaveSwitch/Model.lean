import Std.Data.HashMap
/-!
# 盤面を移る操作を含む保存のモデル

1 つのタブ（T）が盤面 A を開いて編集し、保存する。途中で「コピーを作る」「クラウドに保存」で
新しい盤面 B を作って移ることがある。別の端末（O）は A にだけ書く。
サインアウト・サインインのダイアログ・再試行のタイマーも入れる。

同じ遷移系の中で、`Cfg.fix = false` は修正前（3ffb7b1）のコードを、`Cfg.fix = true` は
修正後（#159 を merge した 7149548）のコードを、関数ごとに写す。どちらの枝も、写した関数名を
コメントに書いた。

盤面の番号: 0 = クラウドに無い（`cloud_ba === ""`）、1 = A、2 = 新しく作る B。
-/
namespace SaveSwitch

def ins (x : Nat) : List Nat → List Nat
  | [] => [x]
  | y :: ys => if x < y then x :: y :: ys else if x == y then y :: ys else y :: ins x ys

def union (a b : List Nat) : List Nat := b.foldl (fun acc x => ins x acc) a

def sub (a b : List Nat) : Bool := a.all (b.contains ·)

/-- 保存する文書。`title` は最後の改名の編集番号。コピーの題（`" (copy)"` を足す）は 100 を足して表す。 -/
structure Doc where
  v : Nat
  items : List Nat
  title : Nat
deriving BEq, Hashable, Repr, Inhabited

/-- 題が持つ改名の番号（コピーの題は元の題の改名を含む）。 -/
def Doc.titleEdit (d : Doc) : Nat := d.title % 100

/-- `big` が `small` の編集をすべて含む。題は後の改名が前の改名を含むとみなす。 -/
def contains (big small : Doc) : Bool :=
  sub small.items big.items && small.titleEdit ≤ big.titleEdit

/-- 修正後の `sync_version.ts` の、盤面ごとの状態（`TSync`）。`present = false` は Map に無い。
    `own`・`pending` の要素は (保存の通し番号, 文書)。通し番号はオブジェクトの同一性の代わり。 -/
structure FS where
  present : Bool := false
  base : Option Doc := none
  baseIsOwn : Bool := false
  own : List (Nat × Doc) := []
  pending : List (Nat × Doc) := []
deriving BEq, Hashable, Repr, Inhabited

/-- 修正前の `sync_version.ts` の、タブに 1 つの状態。`of_ba` は違う盤面で呼ばれると作り直す。 -/
structure MS where
  ba : Nat := 0
  base : Option Nat := none
  own : List Nat := []
  inflight : Nat := 0
deriving BEq, Hashable, Repr, Inhabited

/-- 送った保存（transaction）。st: 0 未実行、1 書いた、2 書かずに終わった、3 競合、4 一時的なエラー、5 恒久的なエラー、
    6 書いたのに一時的なエラーが返る（SDK のやり直しが、最初の書き込みの後にすべて通信エラーで終わった） -/
structure Txn where
  id : Nat
  ba : Nat
  doc : Doc
  st : Nat := 0
deriving BEq, Hashable, Repr, Inhabited

/-- `save_new` の要求。kind: 1 = `initial_save`、2 = `make_copy`。 -/
structure Creation where
  doc : Doc
  kind : Nat
  anyone : Bool
  titleBefore : Nat
  committed : Bool := false
deriving BEq, Hashable, Repr, Inhabited

structure St where
  srvA : Doc
  srvB : Option Doc
  -- タブの global
  cloud : Nat
  items : List Nat
  title : Nat
  L : Nat
  anyone : Bool
  meWriter : Bool
  localChange : Bool
  done : Bool
  saveError : Bool
  conflict : Nat
  /-- `auth.currentUser !== null` -/
  authUser : Bool
  /-- `g.user !== null`（onAuthStateChanged で後から追いつく） -/
  gUser : Bool
  dialog : Bool
  /-- 修正後の `cloud_save_request`（盤面, 0 resume / 1 create / 2 copy） -/
  req : Option (Nat × Nat)
  /-- サインインの callback がまだ走っていない -/
  finishPending : Bool
  retry : Nat
  /-- 生きているリスナーの盤面と、まだ届いていない通知 -/
  sub : Nat
  q : List Doc
  /-- 購読した直後の最初の通知がまだ（staleFirst = false のとき、届く時点のサーバの版を届ける） -/
  initPending : Bool
  ms : MS
  fA : FS
  fB : FS
  fSub : Nat
  txns : List Txn
  creation : Option Creation
  created : Bool
  /-- 利用者が頼んだ新しい盤面の作成（0 なし、1 クラウド保存、2 コピー） -/
  asked : Nat
  -- 記録（コードには無い）
  edA : List Nat
  edB : List Nat
  bkA : List Nat
  nextEdit : Nat
  tEdits : Nat
  clock : Nat
  seq : Nat
  transient : Nat
  permanent : Nat
  lostAcks : Nat
  oLeft : Nat
  signOuts : Nat
  copies : Nat
  initials : Nat
  devOpens : Nat
deriving BEq, Hashable, Repr, Inhabited

structure Cfg where
  name : String
  fix : Bool := false
  /-- 最初に開いている盤面（0 = クラウドに無い、1 = A） -/
  start : Nat := 1
  maxEdits : Nat := 2
  renames : Bool := false
  transient : Nat := 0
  permanent : Nat := 0
  /-- 書いたのに一時的なエラーが返る回数 -/
  lostAcks : Nat := 0
  otherEdits : Nat := 0
  signOuts : Nat := 0
  loggedIn : Bool := true
  /-- A が誰でも書ける（自分は writers にいない） -/
  aAnyone : Bool := false
  copies : Nat := 0
  initials : Nat := 0
  devOpens : Nat := 0
  /-- 自動バックアップ（`to_make_local_backup`） -/
  backups : Bool := false
  /-- 盤面 A を離れた後、A の編集がサーバの A にあることまで求める（エラーと他の端末が無い構成で使う） -/
  strongB2 : Bool := false
  /-- 新しい盤面の作成を待つ間にも編集できる -/
  editsDuringCreation : Bool := true
  /-- 購読した直後の最初の通知が、購読した時点の版のまま、その後の自分の保存の応答より遅れて届きうる -/
  staleFirst : Bool := false
  /-- 仕様の別案（入れていない）: 自動バックアップが無効なら、修正後の 2 か所の控え（盤面を移る直前、移った後の失敗）も残さない -/
  optStrictBackupOff : Bool := false
  /-- 変異: 修正後の save.ts の catch から「一時的なエラーなら自分の版の記録を残す」を外す（反例が出続けることを確かめる） -/
  mutForgetOwnOnTransient : Bool := false
  limit : Nat := 4000000

def init (cfg : Cfg) : St :=
  let a : Doc := { v := 1, items := [], title := 0 }
  { srvA := a, srvB := none,
    cloud := cfg.start, items := [], title := 0, L := 1,
    anyone := cfg.aAnyone, meWriter := !cfg.aAnyone, localChange := false, done := true,
    saveError := false, conflict := 0, authUser := cfg.loggedIn, gUser := cfg.loggedIn,
    dialog := false, req := none, finishPending := false, retry := 0,
    sub := cfg.start, q := [], initPending := false, ms := { ba := cfg.start, base := some 1 },
    fA := if cfg.start == 1 then { present := true, base := some a } else {},
    fB := {}, fSub := cfg.start, txns := [], creation := none, created := false, asked := 0,
    edA := [], edB := [], bkA := [], nextEdit := 1, tEdits := 0, clock := 1, seq := 0,
    transient := cfg.transient, permanent := cfg.permanent, lostAcks := cfg.lostAcks, oLeft := cfg.otherEdits,
    signOuts := cfg.signOuts, copies := cfg.copies, initials := cfg.initials, devOpens := cfg.devOpens }

def tabDoc (s : St) : Doc := { v := s.L, items := s.items, title := s.title }

def srvOf (s : St) (ba : Nat) : Option Doc :=
  if ba == 1 then some s.srvA else if ba == 2 then s.srvB else none

def fsGet (s : St) (ba : Nat) : FS := if ba == 1 then s.fA else if ba == 2 then s.fB else {}

def fsSet (s : St) (ba : Nat) (f : FS) : St :=
  if ba == 1 then { s with fA := f } else if ba == 2 then { s with fB := f } else s

/-- 修正前の `of_ba` -/
def ofBa (s : St) (ba : Nat) : St :=
  if s.ms.ba == ba then s else { s with ms := { ba := ba } }

def canWrite (s : St) : Bool := s.anyone || (s.meWriter && s.gUser)

/-- `local_save(ba, doc, force)` → `add_backup`。A の控えに入った小札だけを記録する。 -/
def localSave (cfg : Cfg) (s : St) (ba : Nat) (d : Doc) (force : Bool) : St :=
  if (force || cfg.backups) && ba == 1 then { s with bkA := union s.bkA d.items } else s

/-- `not_login_then_show_dialog(action)`。action: 0 resume / 1 create / 2 copy -/
def showDialog (cfg : Cfg) (s : St) (action : Nat) : St :=
  if cfg.fix then
    let setReq := !s.dialog || (s.req.map (·.1)) != some s.cloud || action != 0
    { s with req := if setReq then some (s.cloud, action) else s.req, dialog := true }
  else { s with dialog := true }

abbrev Step := String × St × List String

/-- サーバの盤面に書き、その盤面を購読していれば通知を積む。 -/
def writeSrv (s : St) (ba : Nat) (d : Doc) : St :=
  let s := if ba == 1 then { s with srvA := d } else { s with srvB := some d }
  if s.sub == ba && !s.initPending then { s with q := s.q ++ [d] } else s

/-- `set_up_read_subscription(ba)` のリスナーを張る。 -/
def subscribe (cfg : Cfg) (s : St) (ba : Nat) (d : Doc) : St :=
  if cfg.staleFirst then { s with sub := ba, q := [d], initPending := false }
  else { s with sub := ba, q := [], initPending := true }

/-- `save()` -/
def save (cfg : Cfg) (s : St) : St :=
  if !s.authUser then
    let s := showDialog cfg s 0
    -- 修正後: 再試行が消えても watcher が編集を守る
    if cfg.fix then { s with localChange := true } else s
  else
  let ba := s.cloud
  if s.conflict == ba then localSave cfg s ba (tabDoc s) true
  else
  -- set_status("uploading")、if_not_in_writer_add_self
  let s := { s with done := false, meWriter := true }
  let d := tabDoc s
  let s := localSave cfg s ba d false
  let id := s.seq
  let s := { s with seq := s.seq + 1, txns := s.txns ++ [{ id := id, ba := ba, doc := d }] }
  if cfg.fix then
    -- begin_write(ba, doc)
    let f := fsGet s ba
    fsSet s ba { f with present := true, own := f.own ++ [(id, d)], pending := f.pending ++ [(id, d)] }
  else
    -- note_own_write(ba, version)、begin_write(ba)
    let s := ofBa s ba
    { s with ms := { s.ms with own := ins d.v s.ms.own, inflight := s.ms.inflight + 1 } }

/-- `LocalChangeWatcher` の effect。依存（cloud_ba, is_local_change, last_updated, user）が変わると走る。 -/
def watcher (cfg : Cfg) (s : St) : St :=
  if s.cloud == 0 || !s.localChange || !canWrite s then s
  else if !s.authUser then showDialog cfg s 0
  else save cfg { s with localChange := false }

def deps (s : St) : Nat × Bool × Nat × Bool := (s.cloud, s.localChange, s.L, s.gUser)

/-- 1 手の後、依存が変わっていれば watcher を走らせる（React の effect）。 -/
def settle (cfg : Cfg) (before after : St) : St := Id.run do
  let mut prev := before
  let mut cur := after
  for _ in [0:3] do
    if deps prev == deps cur then break
    let next := watcher cfg cur
    prev := cur
    cur := next
  return cur

/-- 新しい盤面の作成を始める（`save_new` の前半）。頼まれていない作成は PB3。 -/
def startCreation (s : St) (kind : Nat) (d : Doc) (anyone : Bool) : St × List String :=
  if s.created || s.creation.isSome then
    (s, ["PB3 2 つ目の新しい盤面を作る（モデルの範囲外なので打ち切る）"])
  else
    let viol := if s.asked == 0 then ["PB3 頼んでいない新しい盤面を作る"] else []
    ({ s with creation := some { doc := d, kind := kind, anyone := anyone, titleBefore := s.title },
              asked := 0, done := false }, viol)

/-- `initial_save()` -/
def initialSaveCode (cfg : Cfg) (s : St) : St × List String :=
  if !s.authUser then (showDialog cfg s 1, []) else
  startCreation s 1 (tabDoc s) true

/-- `make_copy()`（`stop_current_subscription` を含む） -/
def makeCopyCode (cfg : Cfg) (s : St) : St × List String :=
  if !s.authUser then (showDialog cfg s 2, []) else
  let s := { s with sub := 0, q := [], initPending := false }
  startCreation s 2 { tabDoc s with title := s.title % 100 + 100 } s.anyone

def onConflict (cfg : Cfg) (s : St) (ba : Nat) (d : Doc) : St :=
  let s := localSave cfg s ba d true
  if s.cloud == ba then { s with conflict := ba, done := false } else s

/-- 競合を表示するとき、サーバの版がすでに手元の編集をすべて含んでいれば、理由の無い競合（P7）。 -/
def conflictCheck (s : St) (ba : Nat) : List String :=
  if s.cloud != ba || s.conflict == ba then [] else
  match srvOf s ba with
  | some d => if contains d (tabDoc s) then
      [s!"P7 理由の無い競合: 盤面{ba} のサーバ {repr d} は手元 {repr (tabDoc s)} をすべて含む"] else []
  | none => []

def stillSaving (s : St) : Bool :=
  s.txns.any (·.ba == s.cloud) || s.retry == s.cloud || (s.localChange && s.authUser && canWrite s)

/-- 完了の表示を付けるときの P3 -/
def doneCheck (s : St) (why : String) : List String :=
  match srvOf s s.cloud with
  | some d => if contains d (tabDoc s) || stillSaving s then [] else
      [s!"P3 保存済みと表示して失う（{why}）: 手元 {repr (tabDoc s)}、サーバ {repr d}"]
  | none => []

def confirm (pending : List (Nat × Doc)) (d : Doc) : List (Nat × Doc) :=
  pending.filter fun p => !(p.2.v < d.v || p.2 == d)

/-- transaction の本体（読んで書くまでを 1 手として写す） -/
def runTxn (cfg : Cfg) (s : St) (j : Nat) : List Step :=
  let t := s.txns[j]!
  if t.st != 0 then [] else
  let setT (s : St) (st : Nat) : St := { s with txns := s.txns.set j { t with st := st } }
  let errs : List Step :=
    (if s.transient > 0 then
      [(s!"盤面{t.ba} の保存 v={t.doc.v}: 一時的なエラー", { setT s 4 with transient := s.transient - 1 }, [])] else []) ++
    (if s.permanent > 0 then
      [(s!"盤面{t.ba} の保存 v={t.doc.v}: 恒久的なエラー", { setT s 5 with permanent := s.permanent - 1 }, [])] else [])
  let write (s : St) (sd : Doc) : Step :=
    let viol := if contains t.doc sd then [] else
      [s!"P1 サーバで上書きして失う: 盤面{t.ba} の {repr sd} を {repr t.doc} で上書き"]
    (s!"盤面{t.ba} の保存 v={t.doc.v}: サーバに書く 小札={t.doc.items} 題={t.doc.title}", writeSrv (setT s 1) t.ba t.doc, viol)
  let main : Step :=
    match srvOf s t.ba with
    | none => (s!"盤面{t.ba} の保存: サーバに無い → 競合", setT s 3, [])
    | some sd =>
      if cfg.fix then
        let f := fsGet s t.ba
        if !(f.present && f.pending.any (·.1 == t.id)) then
          (s!"盤面{t.ba} の保存 v={t.doc.v}: もう確定済みなので書かない", setT s 2, [])
        else
          -- version_origin（of_ba が無ければ作る）
          let s := fsSet s t.ba { f with present := true }
          let own := f.own.any (·.2 == sd) || (f.base == some sd && f.baseIsOwn)
          let base := f.base == some sd && !f.baseIsOwn
          if !own && !base then (s!"盤面{t.ba} の保存 v={t.doc.v}: サーバは他の版 v={sd.v} → 競合", setT s 3, [])
          else if own && sd.v ≥ t.doc.v then
            if sd.v == t.doc.v && sd != t.doc then (s!"盤面{t.ba} の保存 v={t.doc.v}: 同じ版の別内容 → 競合", setT s 3, [])
            else (s!"盤面{t.ba} の保存 v={t.doc.v}: サーバは自分の同じか新しい版 → 書かない", setT s 2, [])
          else write s sd
      else
        let s := ofBa s t.ba
        let may := s.ms.base == some sd.v || s.ms.own.contains sd.v
        if !may then (s!"盤面{t.ba} の保存 v={t.doc.v}: サーバ v={sd.v} を上書きしてよい版と認めない → 競合", setT s 3, [])
        else if s.ms.own.contains sd.v && sd.v ≥ t.doc.v then
          (s!"盤面{t.ba} の保存 v={t.doc.v}: サーバは自分の同じか新しい版 → 書かない", setT s 2, [])
        else write s sd
  -- 書けたのに、アプリには一時的なエラーが返る
  let lost : List Step :=
    let (l, s1, v) := main
    if s.lostAcks == 0 || s1.txns[j]!.st != 1 then [] else
    [(l ++ "、ただし応答は一時的なエラー",
      { s1 with txns := s1.txns.set j { t with st := 6 }, lostAcks := s1.lostAcks - 1 }, v)]
  main :: lost ++ errs

/-- 修正後の `end_write(ba, doc, wrote, may_have_written)`。戻り値は was_pending。 -/
def endWriteF (s : St) (t : Txn) (wrote : Bool) (mayHaveWritten : Bool := false) : St × Bool :=
  let f := fsGet s t.ba
  if !f.present then (s, false) else
  let was := f.pending.any (·.1 == t.id)
  let pending := f.pending.filter (·.1 != t.id)
  let pending := if was && wrote then confirm pending t.doc else pending
  let own := if !wrote && !mayHaveWritten then f.own.filter (·.1 != t.id) else f.own
  let f' : FS := { f with pending := pending, own := own }
  let f' : FS := if pending.isEmpty && t.ba != s.fSub then {} else f'
  (fsSet s t.ba f', was)

/-- transaction の then / catch -/
def finishTxn (cfg : Cfg) (s : St) (j : Nat) : List Step :=
  let t := s.txns[j]!
  if t.st == 0 then [] else
  let s := { s with txns := s.txns.eraseIdx j }
  let lbl := s!"盤面{t.ba} の保存 v={t.doc.v} の応答"
  if cfg.fix then
    if t.st ≤ 2 then
      let (s, _) := endWriteF s t (t.st == 1)
      if s.cloud != t.ba then [(lbl ++ "（開いている盤面が違うので何もしない）", s, [])]
      else if s.conflict == t.ba || t.doc.v != s.L || t.doc != tabDoc s then
        [(lbl ++ "（新しい編集があるので完了にしない）", s, [])]
      else
        let s := { s with retry := if s.retry == t.ba then 0 else s.retry, done := true, saveError := false }
        [(lbl ++ " → 完了", s, doneCheck s "保存の成功")]
    else
      -- save.ts の catch: 一時的なエラーなら書けたかもしれないので、自分の版の記録を残す
      let (s, was) := endWriteF s t false (!cfg.mutForgetOwnOnTransient && (t.st == 4 || t.st == 6))
      if !was then [(lbl ++ "（確定済みの要求の失敗なので無視）", s, [])]
      else if t.st == 3 then [(lbl ++ " → 競合", onConflict cfg s t.ba t.doc, conflictCheck s t.ba)]
      else if s.cloud != t.ba then
        [(lbl ++ " → 失敗（開いている盤面が違う）",
          if !cfg.backups && !cfg.optStrictBackupOff then localSave cfg s t.ba t.doc true else s, [])]
      else if t.st == 4 || t.st == 6 then
        [(lbl ++ " → 一時的なエラー、再試行を予約", { s with retry := t.ba, done := false }, [])]
      else
        let s := if !cfg.backups then localSave cfg s t.ba t.doc true else s
        [(lbl ++ " → 保存エラー", { s with done := false, saveError := true }, [])]
  else
    let s := ofBa s t.ba
    let s := { s with ms := { s.ms with inflight := s.ms.inflight - 1 } }
    if t.st ≤ 2 then
      if t.doc.v != s.L then [(lbl ++ "（版が今の版と違うので完了にしない）", s, [])]
      else
        let s := { s with done := true, saveError := false }
        [(lbl ++ " → 完了", s, doneCheck s "保存の成功")]
    else if t.st == 3 then [(lbl ++ " → 競合", onConflict cfg s t.ba t.doc, conflictCheck s t.ba)]
    else if t.st == 4 || t.st == 6 then
      [(lbl ++ " → 一時的なエラー、再試行を予約", { s with retry := t.ba, done := false }, [])]
    else
      let s := if !cfg.backups then localSave cfg s t.ba t.doc true else s
      [(lbl ++ " → 保存エラー", { s with done := false, saveError := true }, [])]

def unsavedCode (cfg : Cfg) (s : St) (ba : Nat) : Bool :=
  let inflight := if cfg.fix then !(fsGet s ba).pending.isEmpty
    else s.ms.ba == ba && s.ms.inflight > 0
  s.localChange || inflight || s.retry == ba || s.saveError || s.conflict == ba

/-- 通知で手元を置き換える。P2 を調べる。 -/
def replaceLocal (cfg : Cfg) (s : St) (ba : Nat) (d : Doc) : St × List String :=
  let viol := if contains d (tabDoc s) then [] else
    [s!"P2 手元で置き換えて失う: 盤面{ba} の手元 {repr (tabDoc s)} を {repr d} で置き換えた"]
  let s := { s with items := d.items, title := d.title, L := d.v }
  let s := if canWrite s && cfg.backups then localSave cfg s ba d false else s
  (s, viol)

/-- リスナーの通知（`set_up_read_subscription` の onSnapshot）。途中の通知は飛ばしてよい。 -/
def deliver (cfg : Cfg) (s : St) : List Step :=
  let cands : List (Doc × St) :=
    if s.initPending then
      match srvOf s s.sub with
      | some d => [(d, { s with initPending := false, q := [] })]
      | none => []
    else (List.range s.q.length).map fun k => (s.q[k]!, { s with q := s.q.drop (k + 1) })
  cands.map fun (d, s) =>
    let ba := s.sub
    let lbl := s!"盤面{ba} の通知 v={d.v} 小札={d.items} 題={d.title}"
    if s.cloud != ba then (lbl ++ "（開いている盤面が違うので無視）", s, []) else
    if cfg.fix then
      let f := fsGet s ba
      let s := fsSet s ba { f with present := true }
      let own := f.own.any (·.2 == d) || (f.base == some d && f.baseIsOwn)
      let base := f.base == some d && !f.baseIsOwn
      if own || (base && d.v == s.L) then
        let matchesLocal := d.v == s.L && ((base && !unsavedCode cfg s ba) || tabDoc s == d)
        let s := if own then
            let f' : FS := { f with present := true, base := some d, baseIsOwn := true }
            fsSet s ba { f' with pending := confirm f.pending d, own := f.own.filter (·.2.v > d.v) }
          else s
        if !matchesLocal then (lbl ++ "（自分の保存・既知の版。完了にしない）", s, [])
        else let s := { s with done := true }
          (lbl ++ "（今の内容が確定 → 完了）", s, doneCheck s "通知")
      -- 修正後: 手元に未保存があるか、自分が保存で追い越した元の版（新しい盤面の遅れた最初の通知）
      else if unsavedCode cfg s ba || (base && d.v < s.L) then
        if base then (lbl ++ "（既知の版、手元に未保存があるか、手元が新しい）", s, [])
        else (lbl ++ "（手元に未保存あり → 競合）", onConflict cfg s ba (tabDoc s), conflictCheck s ba)
      else
        let (s, viol) := replaceLocal cfg s ba d
        let f2 : FS := { present := true, base := some d, baseIsOwn := false, own := [], pending := (fsGet s ba).pending }
        let s := fsSet s ba f2
        let s := { s with done := true }
        (lbl ++ " → 手元を置き換える", s, viol ++ doneCheck s "通知で置き換え")
    else
      if d.v == s.L then
        let s := ofBa s ba
        let s := { s with ms := { s.ms with base := some d.v }, done := true }
        (lbl ++ "（今の版と同じ → 完了）", s, doneCheck s "通知")
      else if (ofBa s ba).ms.own.contains d.v then (lbl ++ "（自分の古い保存）", ofBa s ba, [])
      else
        let s := ofBa s ba
        if unsavedCode cfg s ba then (lbl ++ "（手元に未保存あり → 競合）", onConflict cfg s ba (tabDoc s), conflictCheck s ba)
        else
          let (s, viol) := replaceLocal cfg s ba d
          let s := { s with ms := { s.ms with base := some d.v }, done := true }
          (lbl ++ " → 手元を置き換える", s, viol ++ doneCheck s "通知で置き換え")

/-- `save_new` の then（作成の応答） -/
def createResponse (cfg : Cfg) (s : St) (c : Creation) : Step :=
  let d := c.doc
  let s := { s with creation := none, created := true }
  if cfg.fix then
    -- back_up_before_switch
    let force := !(cfg.optStrictBackupOff && !cfg.backups)
    let s := if s.cloud != 2 && s.retry != 0 && s.retry == s.cloud then
        { localSave cfg s s.cloud (tabDoc s) force with retry := 0 } else s
    let s := { s with done := true, saveError := false, conflict := 0, cloud := 2, meWriter := true,
                      anyone := c.anyone }
    let s := if s.title == c.titleBefore then { s with title := d.title } else s
    -- 作成を待つ間の編集は元の盤面に行った。画面の内容を新しい盤面に保存する
    let s := if s.L != d.v then { s with localChange := true } else s
    let s := { s with fB := { s.fB with present := true, base := some d, baseIsOwn := false, own := [] } }
    -- set_up_read_subscription → subscribe_to_board_versions
    let s := { s with fSub := 2, fA := if s.fA.pending.isEmpty then {} else s.fA }
    let s := subscribe cfg s 2 d
    (s!"新しい盤面 B の作成の応答 → B に移る", s, doneCheck s "作成の応答")
  else
    let s := { s with done := true, cloud := 2, meWriter := true, anyone := c.anyone, title := d.title }
    let s := ofBa s 2
    let s := { s with ms := { s.ms with base := some d.v } }
    let s := subscribe cfg s 2 d
    (s!"新しい盤面 B の作成の応答 → B に移る", s, doneCheck s "作成の応答")

/-- サインインの callback（修正前: `save_after_sign_in`、修正後: `finish_sign_in`） -/
def finishSignIn (cfg : Cfg) (s : St) : St × List String :=
  let s := { s with finishPending := false }
  if cfg.fix then
    if !s.dialog then (s, []) else
    let r := s.req
    let s := { s with dialog := false, req := none }
    let act := match r with
      | some (b, a) => if b != s.cloud then none else some a
      | none => some (if s.cloud != 0 then 0 else 1)
    match act with
    | some 1 => initialSaveCode cfg s
    | some 2 => makeCopyCode cfg s
    | _ => (s, [])
  else
    let (s, v) := if !(s.cloud != 0 && canWrite s) then initialSaveCode cfg s else (s, [])
    ({ s with dialog := false }, v)

def steps (cfg : Cfg) (s : St) : List Step :=
  let edits : List Step :=
    if s.tEdits ≥ cfg.maxEdits || (!cfg.editsDuringCreation && s.creation.isSome) then [] else
    let e := s.nextEdit
    let base (s : St) : St :=
      { s with L := s.clock + 1, clock := s.clock + 1, localChange := true, nextEdit := e + 1,
               tEdits := s.tEdits + 1 }
    let edA := if s.cloud == 1 then ins e s.edA else s.edA
    let edB := if s.cloud == 2 then ins e s.edB else s.edB
    let item := { (base s) with items := ins e s.items, edA := edA, edB := edB }
    [(s!"T: 小札 e{e} を足す（盤面{s.cloud}）", item, [])] ++
    (if cfg.renames then [(s!"T: 題を e{e} に変える（盤面{s.cloud}）", { (base s) with title := e }, [])] else [])
  let other : List Step :=
    if s.oLeft == 0 then [] else
    let e := s.nextEdit
    let d : Doc := { v := s.clock + 1, items := ins e s.srvA.items, title := s.srvA.title }
    [(s!"O: 盤面A に小札 e{e} を足して保存（v={d.v}）",
      writeSrv { s with clock := s.clock + 1, nextEdit := e + 1, oLeft := s.oLeft - 1 } 1 d, [])]
  let retry : List Step :=
    if s.retry == 0 then [] else
    let b := s.retry
    let s := { s with retry := 0 }
    [(s!"T: 盤面{b} の再試行が動く", if s.cloud == b then save cfg s else s, [])]
  let copy : List Step :=
    if s.copies == 0 || s.cloud != 1 || s.creation.isSome || s.created then [] else
    let (s', v) := makeCopyCode cfg { s with copies := s.copies - 1, asked := 2 }
    [("T: コピーを作る", s', v)]
  let initial : List Step :=
    if s.initials == 0 || s.creation.isSome || s.created || !(s.cloud == 0 || !canWrite s) then [] else
    let (s', v) := initialSaveCode cfg { s with initials := s.initials - 1, asked := 1 }
    [("T: クラウドに保存（Enable Cloud Auto-Save）", s', v)]
  let creation : List Step :=
    match s.creation with
    | none => []
    | some c =>
      if !c.committed then
        [("サーバに盤面 B ができる", { s with srvB := some c.doc, creation := some { c with committed := true } }, [])]
      else [createResponse cfg s c]
  let auth : List Step :=
    (if s.signOuts > 0 && s.authUser then
      [("T: サインアウト", { s with authUser := false, signOuts := s.signOuts - 1 }, [])] else []) ++
    (if s.gUser != s.authUser then [("T: g.user が認証に追いつく", { s with gUser := s.authUser }, [])] else []) ++
    -- サインインと、その callback・g.user の更新は続けて起きる（順はどちらもある）
    (if s.dialog && !s.authUser then
      let s := { s with authUser := true, finishPending := true }
      let (a, va) := finishSignIn cfg s
      let a := settle cfg s a
      let a := { a with gUser := true }
      let b := settle cfg s { s with gUser := true }
      let (b, vb) := finishSignIn cfg b
      [("T: ダイアログで同じアカウントにサインイン（callback の後に g.user が追いつく）", a, va),
       ("T: ダイアログで同じアカウントにサインイン（g.user が追いついた後に callback）", b, vb)] else []) ++
    (if s.dialog then [("T: ダイアログを閉じる（Do not save）", { s with dialog := false, req := none }, [])] else []) ++
    (if s.devOpens > 0 && !s.dialog then
      [("T: 開発用メニューの Cloud Save でダイアログを開く", { s with dialog := true, devOpens := s.devOpens - 1 }, [])]
     else [])
  let tx := (List.range s.txns.length).flatMap fun j => runTxn cfg s j ++ finishTxn cfg s j
  edits ++ other ++ retry ++ copy ++ initial ++ creation ++ auth ++ deliver cfg s ++ tx

/-- 状態ごとに調べる性質 -/
def invariants (cfg : Cfg) (s : St) : List String :=
  let p4 : List String :=
    match srvOf s s.cloud with
    | some d =>
      if contains d (tabDoc s) then [] else
      if s.localChange || unsavedCode cfg s s.cloud || !s.q.isEmpty || s.initPending || s.txns.any (·.ba == s.cloud) ||
         s.creation.isSome || s.finishPending then [] else
      [s!"P4 黙って保存されない: 盤面{s.cloud} の手元 {repr (tabDoc s)} がサーバ {repr d} に無く、印も無い"]
    | none => []
  let p6 : List String :=
    if s.cloud != 0 && s.retry == s.cloud && s.done && !s.localChange && !s.txns.any (·.ba == s.cloud) &&
       (match srvOf s s.cloud with | some d => contains d (tabDoc s) | none => false) then
      [s!"P6 保存が確定した後も再試行が残る（盤面{s.cloud}）"] else []
  let pb1 : List String :=
    if s.edB.any (s.srvA.items.contains ·) then
      [s!"PB1 移った後の編集が元の盤面に混ざる: A のサーバ {s.srvA.items}、B での編集 {s.edB}"] else []
  let pb2 : List String :=
    if s.created && s.cloud != 1 && s.txns.isEmpty && s.creation.isNone then
      let lost := s.edA.filter fun e => !(s.srvA.items.contains e) && !(s.bkA.contains e)
      let notOnA := s.edA.filter fun e => !(s.srvA.items.contains e)
      if !lost.isEmpty then
        [s!"PB2 元の盤面での編集が元の盤面にも控えにも無い: {lost}"]
      else if cfg.strongB2 && !notOnA.isEmpty then
        [s!"PB2s 元の盤面での編集が元の盤面のサーバに無い（控えにはある）: {notOnA}"]
      else []
    else []
  p4 ++ p6 ++ pb1 ++ pb2

structure Found where
  kind : String
  trace : List String
  detail : String

def traceOf (parent : Std.HashMap St (St × String)) (s : St) : List String := Id.run do
  let mut out : List String := []
  let mut cur := s
  for _ in [0:300] do
    match parent.get? cur with
    | some (p, l) => out := l :: out; cur := p
    | none => break
  return out

def kindOf (v : String) : String := (v.splitOn " ").head!

/-- 幅優先ですべての並びを調べる。各性質の最初の反例は最短。 -/
def explore (cfg : Cfg) : Nat × Bool × List Found := Id.run do
  let s0 := init cfg
  let mut parent : Std.HashMap St (St × String) := {}
  let mut seen : Std.HashSet St := ({} : Std.HashSet St).insert s0
  let mut frontier : Array St := #[s0]
  let mut found : List Found := []
  while frontier.size > 0 && seen.size < cfg.limit do
    let mut next : Array St := #[]
    for s in frontier do
      for (l, s1, viol) in steps cfg s do
        let s' := settle cfg s s1
        -- P5: 通知での置き換え（P2 で調べる）以外で、手元の編集が減らない
        let p5 := if l.endsWith "手元を置き換える" || contains (tabDoc s') (tabDoc s) then [] else
          [s!"P5 古い応答が新しい手元の編集を消す: {repr (tabDoc s)} → {repr (tabDoc s')}"]
        let viols := viol ++ p5 ++ (if seen.contains s' then [] else invariants cfg s')
        for v in viols do
          if !(found.any (·.kind == kindOf v)) then
            found := found ++ [{ kind := kindOf v, trace := traceOf parent s ++ [l], detail := v }]
        if !seen.contains s' then
          seen := seen.insert s'
          parent := parent.insert s' (s, l)
          next := next.push s'
    frontier := next
  return (seen.size, frontier.size == 0, found)

end SaveSwitch
