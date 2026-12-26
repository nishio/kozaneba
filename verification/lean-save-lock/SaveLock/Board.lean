/-! 保存を開始した後に別の場を開いたときの、タブ内の状態。 -/
namespace SaveLock

structure BoardVersion where
  base : Option Nat := none
  own : List Nat := []
  inflight : Nat := 0
deriving DecidableEq

/-- TypeScript の盤面 ID ごとの状態。未使用の ID は空の BoardVersion に対応する。 -/
abbrev BoardVersions := Nat → BoardVersion

def updateBoard (versions : BoardVersions) (board : Nat)
    (change : BoardVersion → BoardVersion) : BoardVersions :=
  fun id => if id = board then change (versions id) else versions id

def noteServer (versions : BoardVersions) (board version : Nat) : BoardVersions :=
  updateBoard versions board fun lock => { lock with base := some version }

def startWrite (versions : BoardVersions) (board version : Nat) : BoardVersions :=
  updateBoard versions board fun lock =>
    { lock with own := version :: lock.own, inflight := lock.inflight + 1 }

def endWrite (versions : BoardVersions) (board : Nat) : BoardVersions :=
  updateBoard versions board fun lock => { lock with inflight := lock.inflight - 1 }

/-- コピーに版を記録しても、元の場の遅れて届いた transaction は以前の base / own を参照できる。 -/
theorem open_copy_preserves_original (v : BoardVersions) {original copy : Nat}
    (h : original ≠ copy) (version : Nat) :
    noteServer v copy version original = v original := by
  simp [noteServer, updateBoard, h]

/-- 元の場の保存が終わっても、コピーの base、own、書き込み中の件数はすべて保たれる。 -/
theorem finish_original_preserves_copy (v : BoardVersions) {original copy : Nat}
    (h : copy ≠ original) : endWrite v original copy = v copy := by
  simp [endWrite, updateBoard, h]

/-- 画面が表示している場、再試行を予約した場、オフラインの表示。 -/
structure RetryView where
  opened : Nat
  retry : Option Nat
  offlineMessage : Bool

def transientFailure (view : RetryView) (board : Nat) : RetryView :=
  if board = view.opened then { view with retry := some board, offlineMessage := true }
  else view

theorem failure_of_closed_board (view : RetryView) {board : Nat} (h : board ≠ view.opened) :
    transientFailure view board = view := by
  simp [transientFailure, h]

theorem failure_of_open_board (view : RetryView) :
    (transientFailure view view.opened).retry = some view.opened := by
  simp [transientFailure]

/-- クラウドの場で watcher がまだ渡していない編集がある間の表示と離脱確認。 -/
def showsDone (statusDone localChange : Bool) : Bool :=
  statusDone && !localChange

def warnsOnCloudExit (localChange uploading saveError conflict retry : Bool) : Bool :=
  localChange || uploading || saveError || conflict || retry

theorem before_watcher (done uploading error conflict retry : Bool) :
    showsDone done true = false ∧ warnsOnCloudExit true uploading error conflict retry = true := by
  simp [showsDone, warnsOnCloudExit]

end SaveLock
