// One tab, another device, the server. Boards A (opened at start), B and C
// (created by this tab through save_new). `fix` selects the code:
//   false: before the fix, 3ffb7b1
//   true:  after the fix, main after #159 (merged at 7149548; the modeled
//          files are the same at the commit named in modeled-sources.txt)
// In the comments below, "main" is the code before the fix and "fix" the
// code after it. Every edit adds a fresh id; nobody deletes. A Doc is the
// saved content. Line references are to src/ of the respective commit; see
// README.md.
module save {
  type Doc = { v: int, items: Set[int], title: Set[int] }
  type Entry = { doc: Doc, by: str }
  // stage: "sent" (transaction not run yet) / "done" (callback not run yet)
  type Req = { id: int, ba: str, doc: Doc, stage: str, result: str }
  // main: one sync state for the whole tab (sync_version.ts:11-25)
  type SyncM = { ba: str, base: int, own: Set[int], inflight: int }
  // fix: a sync state per board; own/pending are object identities (id) of sent docs
  type PDoc = { id: int, doc: Doc }
  type SyncF = { live: bool, hasBase: bool, base: Doc, baseIsOwn: bool, own: Set[PDoc], pending: Set[PDoc] }
  type Creating = { active: bool, kind: str, doc: Doc, titleBefore: Set[int], fromBa: str, aw: bool }
  type Row = { ba: str, doc: Doc }
  type Ask = { has: bool, ba: str, act: str }
  type Model = {
    fix: bool, autoBackup: bool, collide: bool, ackLoss: bool, strict: bool,
    // a mutant of the fix: forget this tab's own document on a transient error,
    // as the fix did before this model found the false conflict it causes
    mutForgetOwn: bool,
    hist: str -> List[Entry], writers: str -> Set[str], anyoneW: str -> bool,
    ba: str, local: Doc, changed: bool, status: str, saveError: bool, conflictBa: str,
    user: str, dialog: bool, ask: Ask, intent: str, physics: bool,
    subscribed: str, seen: int, retry: str,
    syncM: SyncM, syncF: str -> SyncF, subscribedF: str,
    reqs: Set[Req], nextReq: int, creating: Creating, backups: Set[Row],
    nextId: int, nextBoard: int, mine: Set[int], editBoard: int -> str,
    known: str -> Set[int], allowed: str -> Set[int],
    nEdits: int, nOther: int, nSignOut: int, nPerm: int, nCreate: int,
    serverLoss: bool, localLoss: bool, cross: bool,
    falseConflictTxn: bool, falseConflictListen: bool, falseConflictClean: bool, conflictOnOwn: bool,
    forked: bool, intentIgnored: bool, last: str
  }
  var s: Model

  // ---------- bounds ----------
  pure val MAX_EDITS = 4
  pure val MAX_OTHER = 2
  pure val MAX_REQS = 3
  pure val MAX_CREATE = 2
  // an upper bound of the history length of a board within 30 steps
  pure val MAX_HIST = 20

  pure val BOARDS = Set("A", "B", "C")
  pure val emptyDoc: Doc = { v: 0, items: Set(), title: Set() }
  pure val noSyncF: SyncF = { live: false, hasBase: false, base: emptyDoc, baseIsOwn: false, own: Set(), pending: Set() }
  pure val noAsk: Ask = { has: false, ba: "", act: "" }
  pure val notCreating: Creating = { active: false, kind: "", doc: emptyDoc, titleBefore: Set(), fromBa: "", aw: false }

  pure def content(d: Doc): Set[int] = d.items.union(d.title)
  pure def sameContent(a: Doc, b: Doc): bool = a.items == b.items and a.title == b.title
  pure def covers(big: Doc, small: Doc): bool = small.items.subseteq(big.items) and small.title.subseteq(big.title)
  pure def nextEven(x: int): int = (x / 2) * 2 + 2
  pure def lastIdx(m: Model, x: str): int = m.hist.get(x).length() - 1
  pure def headDoc(m: Model, x: str): Doc = m.hist.get(x)[lastIdx(m, x)].doc
  pure def boardExists(m: Model, x: str): bool = BOARDS.contains(x) and m.hist.get(x).length() > 0
  pure def storedContents(m: Model, x: str): Set[Doc] =
    m.hist.get(x).foldl(Set(), (acc, e) => acc.union(Set(e.doc)))
  pure def wasStored(m: Model, x: str, d: Doc): bool =
    boardExists(m, x) and storedContents(m, x).exists(e => sameContent(e, d))

  // can_write.ts: anyone_writable || user in writers
  pure def canWrite(m: Model, x: str): bool =
    x == "" or m.anyoneW.get(x) or (m.user != "" and m.writers.get(x).contains(m.user))
  // Firestore rules for a save (simplified): same condition with a signed-in user
  pure def mayWriteServer(m: Model, x: str): bool =
    m.user != "" and (m.anyoneW.get(x) or m.writers.get(x).contains(m.user))

  pure def localSave(m: Model, x: str, d: Doc, force: bool): Model =
    if (force or m.autoBackup) m.with("backups", m.backups.union(Set({ ba: x, doc: d }))) else m

  // ---------- main: sync_version.ts (one state, reset when another board is named) ----------
  pure def ofBaM(sm: SyncM, x: str): SyncM =
    if (sm.ba != x) { ba: x, base: -1, own: Set(), inflight: 0 } else sm

  // ---------- fix: sync_version.ts (a map of boards) ----------
  pure def ofBaF(sf: str -> SyncF, x: str): SyncF =
    if (sf.get(x).live) sf.get(x) else noSyncF.with("live", true)
  pure def originF(t: SyncF, d: Doc): str =
    if (t.own.exists(p => p.doc == d)) "own"
    else if (t.hasBase and t.base == d) (if (t.baseIsOwn) "own" else "base")
    else "other"
  pure def confirmThrough(t: SyncF, d: Doc): SyncF =
    t.with("pending", t.pending.filter(p => not(p.doc.v < d.v or p.doc == d)))
  pure def noteOwnSnapshot(t: SyncF, d: Doc): SyncF = {
    val t1 = confirmThrough({ ...t, base: d, hasBase: true, baseIsOwn: true }, d)
    t1.with("own", t1.own.filter(p => p.doc.v > d.v))
  }
  pure def noteServerF(t: SyncF, d: Doc): SyncF =
    { ...t, live: true, hasBase: true, base: d, baseIsOwn: false, own: Set() }

  // ---------- not_login_then_show_dialog ----------
  pure def openDialog(m: Model, what: str): Model = {
    val replace = not(m.dialog) or not(m.ask.has) or m.ask.ba != m.ba or what != "resume"
    val intent2 = if (not(m.dialog) or what != "resume") what else m.intent
    { ...m, dialog: true, intent: intent2,
      ask: if (m.fix and replace) { has: true, ba: m.ba, act: what } else m.ask }
  }

  // ---------- save.ts save() ----------
  pure def doSave(m: Model): Model =
    if (m.user == "") {
      val m1 = openDialog(m, "resume")
      // fix save.ts:47-52: keep the edit protected
      if (m.fix) m1.with("changed", true) else m1
    } else if (m.conflictBa == m.ba) localSave(m, m.ba, m.local, true)
    else {
      val d = m.local
      val m1 = localSave(m.with("status", "uploading"), m.ba, d, false)
      val r = { id: m.nextReq, ba: m.ba, doc: d, stage: "sent", result: "" }
      val m2 = { ...m1, reqs: m1.reqs.union(Set(r)), nextReq: m.nextReq + 1 }
      if (m.fix) {
        val t = ofBaF(m2.syncF, m.ba)
        val p = { id: r.id, doc: d }
        m2.with("syncF", m2.syncF.set(m.ba, { ...t, own: t.own.union(Set(p)), pending: t.pending.union(Set(p)) }))
      } else {
        val t = ofBaM(m2.syncM, m.ba)
        m2.with("syncM", { ...t, own: t.own.union(Set(d.v)), inflight: t.inflight + 1 })
      }
    }

  // ---------- the transaction body, atomically with its read ----------
  pure def writeServer(m: Model, r: Req): Model = {
    val h = headDoc(m, r.ba)
    val okIds = m.allowed.get(r.ba).union(m.mine.filter(e => m.editBoard.get(e) == r.ba))
    { ...m,
      hist: m.hist.set(r.ba, m.hist.get(r.ba).append({ doc: r.doc, by: "tab" })),
      known: m.known.set(r.ba, m.known.get(r.ba).union(Set(lastIdx(m, r.ba) + 1))),
      serverLoss: m.serverLoss or not(covers(r.doc, h)),
      cross: m.cross or not(content(r.doc).subseteq(okIds)) }
  }
  pure def conflictTxn(m: Model, r: Req): Model =
    m.with("falseConflictTxn", m.falseConflictTxn or m.known.get(r.ba).contains(lastIdx(m, r.ba)))

  pure def markDone(mm: Model, r: Req, res: str): Model =
    mm.with("reqs", mm.reqs.exclude(Set(r)).union(Set({ ...r, stage: "done", result: res })))
  // returns the model with the request's result set (stage "done")
  pure def txnBody(m: Model, r: Req): Model = {
    val h = headDoc(m, r.ba)
    if (not(mayWriteServer(m, r.ba))) markDone(m, r, "permanent")
    else if (not(m.fix)) {
      // save.ts:56-71 (main)
      val t = ofBaM(m.syncM, r.ba)
      val m0 = m.with("syncM", t)
      val may = h.v == t.base or t.own.contains(h.v)
      if (not(may)) markDone(conflictTxn(m0, r), r, "conflict")
      else if (t.own.contains(h.v) and h.v >= r.doc.v) markDone(m0, r, "skip")
      else markDone(writeServer(m0, r), r, "wrote")
    } else {
      // save.ts:67-98 (fix)
      val live = m.syncF.get(r.ba)
      val pending = live.live and live.pending.exists(p => p.id == r.id)
      if (not(pending)) markDone(m, r, "skipNP")
      else {
        val t = ofBaF(m.syncF, r.ba)
        val m0 = m.with("syncF", m.syncF.set(r.ba, t))
        val o = originF(t, h)
        if (o == "other") markDone(conflictTxn(m0, r), r, "conflict")
        else if (o == "own" and h.v >= r.doc.v) {
          if (h.v == r.doc.v and h != r.doc) markDone(conflictTxn(m0, r), r, "conflict")
          else markDone(m0, r, "skip")
        } else markDone(writeServer(m0, r), r, "wrote")
      }
    }
  }

  pure def onSaveConflict(m: Model, x: str, d: Doc): Model = {
    val m1 = localSave(m, x, d, true)
    if (m1.ba == x) { ...m1, conflictBa: x, status: "conflict" } else m1
  }

  // fix: end_write (sync_version.ts:162-174, the comment and the function); returns (model, was_pending).
  // mayHaveWritten: a transient error, which can arrive after the write
  // reached the server; the document stays this tab's own (save.ts:117)
  pure def endWriteF(m: Model, r: Req, wrote: bool, mayHaveWritten: bool): (Model, bool) = {
    val t = m.syncF.get(r.ba)
    if (not(t.live)) (m, false)
    else {
      val was = t.pending.exists(p => p.id == r.id)
      val t1 = t.with("pending", t.pending.filter(p => p.id != r.id))
      val t2 = if (was and wrote) confirmThrough(t1, r.doc) else t1
      val t3 = if (not(wrote) and not(mayHaveWritten)) t2.with("own", t2.own.filter(p => p.id != r.id)) else t2
      val t4 = if (t3.pending.size() == 0 and r.ba != m.subscribedF) noSyncF else t3
      (m.with("syncF", m.syncF.set(r.ba, t4)), was)
    }
  }

  // the then/catch of write_if_not_changed
  pure def callback(m0: Model, r: Req): Model = {
    val m = m0.with("reqs", m0.reqs.exclude(Set(r)))
    val ok = r.result == "wrote" or r.result == "skip" or r.result == "skipNP"
    if (not(m.fix)) {
      val t = ofBaM(m.syncM, r.ba)
      val m1 = m.with("syncM", t.with("inflight", if (t.inflight > 0) t.inflight - 1 else 0))
      if (ok) {
        if (r.doc.v == m1.local.v) { ...m1, status: "done", saveError: false } else m1
      } else if (r.result == "conflict") onSaveConflict(m1, r.ba, r.doc)
      else if (r.result == "transient") { ...m1, retry: r.ba, status: "retrying" }
      else { ...localSave(m1, r.ba, r.doc, true), status: "notsaved", saveError: true }
    } else {
      val ew = endWriteF(m, r, r.result == "wrote", r.result == "transient" and not(m.mutForgetOwn))
      val m1 = ew._1
      if (ok) {
        if (r.ba != m1.ba) m1
        else if (m1.conflictBa == r.ba or r.doc != m1.local) m1
        else { ...m1, retry: if (m1.retry == r.ba) "" else m1.retry, status: "done", saveError: false }
      } else if (not(ew._2)) m1
      else if (r.result == "conflict") onSaveConflict(m1, r.ba, r.doc)
      else if (r.ba != m1.ba) localSave(m1, r.ba, r.doc, not(m1.strict))
      else if (r.result == "transient") { ...m1, retry: r.ba, status: "retrying" }
      else { ...localSave(m1, r.ba, r.doc, true), status: "notsaved", saveError: true }
    }
  }

  // ---------- set_up_read_subscription.tsx: one snapshot ----------
  pure def follow(m: Model, j: int, d: Doc): Model = {
    val lost = m.local.items.union(m.local.title).intersect(m.mine)
      .filter(e => m.editBoard.get(e) == m.ba).exclude(content(d))
    val m1 = if (canWrite(m, m.ba) and m.autoBackup) m.with("backups", m.backups.union(Set({ ba: m.ba, doc: d }))) else m
    { ...m1, local: d, status: "done", known: m1.known.set(m.ba, m1.known.get(m.ba).union(Set(j))),
      localLoss: m1.localLoss or lost.size() > 0 }
  }
  pure def listenerConflict(m: Model, d: Doc): Model = {
    val m1 = onSaveConflict(m, m.ba, m.local)
    { ...m1, falseConflictListen: m1.falseConflictListen or covers(d, m.local),
      // nothing of this tab is outstanding: no edit for the watcher, no request
      // and the tab was not already in conflict on this board
      falseConflictClean: m1.falseConflictClean or
        (covers(d, m.local) and not(m.changed) and m.reqs.size() == 0 and m.conflictBa != m.ba) }
  }
  pure def deliver(m0: Model, j: int): Model = {
    val x = m0.ba
    val d = m0.hist.get(x)[j].doc
    val m = m0.with("seen", j)
    if (not(m.fix)) {
      val t = ofBaM(m.syncM, x)
      val m1 = m.with("syncM", t)
      val unsaved = m1.changed or t.inflight > 0 or m1.retry == x or m1.saveError or m1.conflictBa == x
      if (d.v == m1.local.v) {
        { ...m1, syncM: t.with("base", d.v), status: "done",
          known: if (sameContent(d, m1.local)) m1.known.set(x, m1.known.get(x).union(Set(j))) else m1.known }
      } else if (t.own.contains(d.v)) m1
      else if (unsaved) listenerConflict(m1, d).with("conflictOnOwn", m1.conflictOnOwn or m1.hist.get(x)[j].by == "tab")
      else follow(m1, j, d).with("syncM", t.with("base", d.v))
    } else {
      val t = ofBaF(m.syncF, x)
      val m1 = m.with("syncF", m.syncF.set(x, t))
      val o = originF(t, d)
      val unsaved = m1.changed or t.pending.size() > 0 or m1.retry == x or m1.saveError or m1.conflictBa == x
      if (o == "own" or (o == "base" and d.v == m1.local.v)) {
        val matches = d.v == m1.local.v and ((o == "base" and not(unsaved)) or d == m1.local)
        val t2 = if (o == "own") noteOwnSnapshot(t, d) else t
        val m2 = m1.with("syncF", m1.syncF.set(x, t2))
        if (not(matches)) m2
        else { ...m2, status: "done", known: m2.known.set(x, m2.known.get(x).union(Set(j))) }
      } else if (unsaved or (o == "base" and d.v < m1.local.v)) {
        // set_up_read_subscription.tsx:70-84: also the base this tab has saved
        // past (the first snapshot of a new board after this tab's save to it)
        if (o == "base") m1 else listenerConflict(m1, d).with("conflictOnOwn", m1.conflictOnOwn or m1.hist.get(x)[j].by == "tab")
      } else follow(m1, j, d).with("syncF", m1.syncF.set(x, noteServerF(t, d)))
    }
  }

  // ---------- creating a board: initial_save, make_copy, save_backup_as_new ----------
  pure def startCreate(m: Model, kind: str, d: Doc, aw: bool): Model =
    { ...m, status: "uploading", nCreate: m.nCreate + 1,
      creating: { active: true, kind: kind, doc: d, titleBefore: m.local.title, fromBa: m.ba, aw: aw } }
  pure def initialSaveCore(m: Model): Model =
    if (m.creating.active or m.nCreate >= MAX_CREATE) m else startCreate(m, "create", m.local, true)
  pure def makeCopyCore(m: Model): Model =
    if (m.creating.active or m.nCreate >= MAX_CREATE or m.ba == "") m
    else {
      // title + " (copy)" is a new title id; stop_current_subscription
      val d = m.local.with("title", m.local.title.union(Set(m.nextId)))
      startCreate({ ...m, nextId: m.nextId + 1, subscribed: "" }, "copy", d, m.anyoneW.get(m.ba))
    }

  pure def createRespond(m: Model): Model = {
    val c = m.creating
    val id = if (m.nextBoard == 0) "B" else "C"
    val m1 = { ...m,
      hist: m.hist.set(id, [{ doc: c.doc, by: "create" }]),
      writers: m.writers.set(id, Set(m.user)), anyoneW: m.anyoneW.set(id, c.aw),
      // B1: the new board may hold what was sent at creation and, as decided
      // with #159 (save_new.ts:44-46), this tab's own edits that are on the
      // screen when it opens (physics moves made while waiting)
      allowed: m.allowed.set(id, content(c.doc).union(if (c.kind == "backup") Set() else
        content(m.local).intersect(m.mine).filter(e => m.editBoard.get(e) == c.fromBa))),
      known: m.known.set(id, Set(0)),
      nextBoard: m.nextBoard + 1, creating: notCreating,
      editBoard: if (c.fromBa == "") m.editBoard.keys().mapBy(e =>
        if (m.editBoard.get(e) == "") id else m.editBoard.get(e)) else m.editBoard }
    // fix save.ts:37-43 back_up_before_switch
    val m2 = if (m1.fix and m1.ba != id and m1.retry != "" and m1.retry == m1.ba)
      localSave(m1, m1.ba, m1.local, not(m1.strict)).with("retry", "") else m1
    val m3 = { ...m2, status: "done", ba: id, subscribed: id, seen: -1,
      saveError: if (m2.fix) false else m2.saveError,
      conflictBa: if (m2.fix) "" else m2.conflictBa }
    if (not(m3.fix)) {
      // main save_new.ts:21-36: title from the doc, items stay
      val newLocal = m3.local.with("title", c.doc.title)
      val lost = m3.local.title.intersect(m3.mine).filter(e => m3.editBoard.get(e) == id).exclude(newLocal.title)
      { ...m3, local: newLocal, syncM: { ba: id, base: c.doc.v, own: Set(), inflight: 0 },
        localLoss: m3.localLoss or (c.kind != "backup" and lost.size() > 0) }
    } else {
      // fix save_new.ts:36-47
      val m4 = if (c.kind == "backup") { ...m3, local: c.doc, changed: false }
        else {
          val mt = if (m3.local.title == c.titleBefore) m3.with("local", m3.local.with("title", c.doc.title)) else m3
          // edits made while waiting (physics moves too) went to the original
          // board: what is on the screen is saved to the new board
          if (mt.local.v != c.doc.v) mt.with("changed", true) else mt
        }
      val sf = BOARDS.mapBy(b =>
        if (b == id) noteServerF(noSyncF, c.doc)
        else if (m4.syncF.get(b).live and m4.syncF.get(b).pending.size() == 0) noSyncF
        else m4.syncF.get(b))
      { ...m4, syncF: sf, subscribedF: id }
    }
  }

  // ---------- sign-in dialog ----------
  pure def judge(m: Model, mm: Model): Model = {
    val c = mm.nCreate > m.nCreate
    { ...mm,
      forked: mm.forked or (c and m.intent == "resume"),
      intentIgnored: mm.intentIgnored or (not(c) and (m.intent == "copy" or m.intent == "create")),
      intent: "" }
  }
  pure def finishSignIn(m0: Model, who: str): Model = {
    val m = m0.with("user", who)
    if (not(m.fix)) {
      // main CloudSaveDialog.tsx:26-29
      val m1 = m.with("dialog", false)
      judge(m, if (not(m.ba != "" and canWrite(m, m.ba))) initialSaveCore(m1) else m1)
    } else {
      // fix CloudSaveDialog.tsx:22-31 finish_sign_in
      val m1 = { ...m, dialog: false, ask: noAsk }
      if (m.ask.has and m.ask.ba != m.ba) judge(m, m1)
      else {
        val todo = if (m.ask.has) m.ask.act
          else if (m.ba == "") "create" else "resume"
        judge(m, if (todo == "create") initialSaveCore(m1)
          else if (todo == "copy") makeCopyCore(m1) else m1)
      }
    }
  }

  // ---------- initial states ----------
  pure def start(fix: bool, collide: bool, ackLoss: bool, strict: bool, mutForgetOwn: bool,
                 autoBackup: bool, aw: bool, startLocal: bool, signedIn: bool): Model = {
    val d0 = { v: 2, items: Set(), title: Set() }
    {
      fix: fix, autoBackup: autoBackup, collide: collide, ackLoss: ackLoss, strict: strict,
      mutForgetOwn: mutForgetOwn,
      hist: Map("A" -> [{ doc: d0, by: "init" }], "B" -> [], "C" -> []),
      writers: Map("A" -> Set("me"), "B" -> Set(), "C" -> Set()),
      anyoneW: Map("A" -> aw, "B" -> false, "C" -> false),
      ba: if (startLocal) "" else "A", local: d0, changed: false, status: "done",
      saveError: false, conflictBa: "",
      user: if (signedIn) "me" else "", dialog: false, ask: noAsk, intent: "", physics: false,
      subscribed: if (startLocal) "" else "A", seen: 0, retry: "",
      syncM: { ba: "A", base: 2, own: Set(), inflight: 0 },
      syncF: BOARDS.mapBy(b => if (b == "A") noteServerF(noSyncF, d0) else noSyncF),
      subscribedF: if (startLocal) "" else "A",
      reqs: Set(), nextReq: 0, creating: notCreating, backups: Set(),
      nextId: 1, nextBoard: 0, mine: Set(), editBoard: Map(),
      known: Map("A" -> Set(0), "B" -> Set(), "C" -> Set()),
      allowed: Map("A" -> Set(), "B" -> Set(), "C" -> Set()),
      nEdits: 0, nOther: 0, nSignOut: 0, nPerm: 0, nCreate: 0,
      serverLoss: false, localLoss: false, cross: false,
      falseConflictTxn: false, falseConflictListen: false, falseConflictClean: false, conflictOnOwn: false,
      forked: false, intentIgnored: false, last: "start"
    }
  }
  action startFull(fix: bool, collide: bool, ackLoss: bool, strict: bool, mutForgetOwn: bool): bool = {
    nondet autoBackup = Set(true, false).oneOf()
    nondet aw = Set(true, false).oneOf()
    nondet startLocal = Set(true, false).oneOf()
    nondet signedIn = Set(true, false).oneOf()
    all {
      signedIn or (aw and not(startLocal)),
      s' = start(fix, collide, ackLoss, strict, mutForgetOwn, autoBackup, aw, startLocal, signedIn)
    }
  }
  action startWith(fix: bool, collide: bool, ackLoss: bool): bool = startFull(fix, collide, ackLoss, false, false)
  action initMain = startWith(false, false, false)
  action initFix = startWith(true, false, false)
  // the commit of a transaction succeeds but the client sees a transient error
  action initMainAck = startWith(false, false, true)
  action initFixAck = startWith(true, false, true)
  // another device may pick the same last_updated as this tab
  action initMainCollide = startWith(false, true, false)
  action initFixCollide = startWith(true, true, false)
  // spec option: with automatic backup off, do not keep the extra backups the
  // fix adds when leaving a board (back_up_before_switch, a late failure of a closed board)
  action initFixStrict = startFull(true, false, false, true, false)
  // mutant: the fix without keeping the own document on a transient error
  // (the false conflict that Quint found must come back)
  action initFixAckMut = startFull(true, false, true, false, true)

  // ---------- events ----------
  // LocalChangeWatcher runs as an effect right after the render of a change,
  // before the next user event. It is deferred only by physics or missing rights.
  val watcherReady = not(s.physics) and s.ba != "" and s.changed and canWrite(s, s.ba) and (s.user != "" or not(s.dialog))
  action edit = {
    nondet kind = Set("item", "title").oneOf()
    val d = s.local
    val e = s.nextId
    val nd = if (kind == "item") { ...d, v: nextEven(d.v), items: d.items.union(Set(e)) }
             else { ...d, v: nextEven(d.v), title: d.title.union(Set(e)) }
    all {
      not(watcherReady),
      s.nEdits < MAX_EDITS, not(s.dialog),
      // Make Copy shows a modal "Loading" dialog. Cloud Save from a cloud board
      // happens only on a board this user cannot write (read-only mode).
      not(s.creating.active) or s.ba == "" or s.creating.kind == "backup",
      canWrite(s, s.ba),
      s' = { ...s, local: nd, changed: true, nextId: e + 1, nEdits: s.nEdits + 1,
             mine: s.mine.union(Set(e)), editBoard: s.editBoard.put(e, s.ba), last: "edit " }
    }
  }
  action physicsOn = all { not(watcherReady), not(s.physics), s.nEdits < MAX_EDITS, s' = { ...s, physics: true, last: "physics on" } }
  // physics.ts step(): positions move. main does not mark the change, fix does (physics.ts:125-133)
  action physicsStep = {
    val e = s.nextId
    val d = s.local.with("items", s.local.items.union(Set(e)))
    all {
      s.physics, s.nEdits < MAX_EDITS,
      s' = { ...s, nextId: e + 1, nEdits: s.nEdits + 1, mine: s.mine.union(Set(e)),
             editBoard: s.editBoard.put(e, s.ba), last: "physics moves items",
             local: if (s.fix) d.with("v", nextEven(d.v)) else d,
             changed: if (s.fix) true else s.changed }
    }
  }
  action physicsOff = all {
    s.physics, not(watcherReady),
    s' = { ...s, physics: false, last: "physics off",
           local: if (s.changed) s.local.with("v", nextEven(s.local.v)) else s.local }
  }
  // LocalChangeWatcher.tsx:19-35
  action watcher = all {
    not(s.physics), s.ba != "", s.changed, canWrite(s, s.ba),
    if (s.user == "") all { not(s.dialog), s' = openDialog(s, "resume").with("last", "watcher: sign-in dialog") }
    else all { s.reqs.size() < MAX_REQS, s' = doSave(s.with("changed", false)).with("last", "watcher saves") }
  }
  action txn = {
    nondet r = s.reqs.filter(q => q.stage == "sent").oneOf()
    nondet outcome = Set("ok", "transient", "permanent", "acklost").oneOf()
    all {
      s.reqs.exists(q => q.stage == "sent"),
      outcome != "acklost" or s.ackLoss,
      outcome != "permanent" or s.nPerm < 1,
      if (outcome == "transient")
        s' = s.with("reqs", s.reqs.exclude(Set(r)).union(Set({ ...r, stage: "done", result: "transient" })))
          .with("last", "txn ")
      else if (outcome == "permanent")
        s' = { ...s, nPerm: s.nPerm + 1, last: "txn ",
               reqs: s.reqs.exclude(Set(r)).union(Set({ ...r, stage: "done", result: "permanent" })) }
      else {
        val m = txnBody(s, r)
        val res = m.reqs.fold("", (acc, q) => if (q.id == r.id) q.result else acc)
        val r2 = { ...r, stage: "done", result: res }
        if (outcome == "acklost" and res == "wrote")
          s' = { ...m, last: "txn wrote, ack lost",
                 reqs: m.reqs.exclude(Set(r2)).union(Set(r2.with("result", "transient"))) }
        else s' = m.with("last", "txn")
      }
    }
  }
  action reply = {
    nondet r = s.reqs.filter(q => q.stage == "done").oneOf()
    all { s.reqs.exists(q => q.stage == "done"), s' = callback(s, r).with("last", "reply ") }
  }
  // save.ts retry timer / online event
  action retryFire = all {
    s.retry != "",
    val b = s.retry
    val m = s.with("retry", "")
    if (m.ba != b) s' = m.with("last", "retry timer (board not open)")
    else all { m.reqs.size() < MAX_REQS, s' = doSave(m).with("last", "retry timer saves ") }
  }
  action listen = all {
    s.subscribed != "", s.subscribed == s.ba, lastIdx(s, s.ba) > s.seen,
    nondet j = 0.to(MAX_HIST).filter(i => i > s.seen and i <= lastIdx(s, s.ba)).oneOf()
    s' = deliver(s, j).with("last", "snapshot ")
  }
  action otherWrite = {
    nondet x = BOARDS.filter(b => boardExists(s, b)).oneOf()
    val h = headDoc(s, x)
    val used = BOARDS.filter(b => boardExists(s, b)).fold(Set(), (acc, b) => acc.union(storedContents(s, b).map(d => d.v)))
    val odd = Set(h.v - 1, h.v, h.v + 1, h.v + 2, h.v + 3).filter(v => v > 0 and v % 2 == 1).exclude(used)
    val coll = if (s.collide and s.ba == x)
      Set(s.local.v).union(s.reqs.filter(q => q.ba == x).map(q => q.doc.v)).exclude(storedContents(s, x).map(d => d.v))
      else Set()
    all {
      s.nOther < MAX_OTHER, BOARDS.exists(b => boardExists(s, b)),
      x == "A" or s.anyoneW.get(x),
      odd.union(coll).size() > 0,
      nondet v = odd.union(coll).oneOf()
      nondet kind = Set("item", "title").oneOf()
      val e = 100 + s.nextId
      val d = if (kind == "item") { ...h, v: v, items: h.items.union(Set(e)) } else { ...h, v: v, title: h.title.union(Set(e)) }
      s' = { ...s, hist: s.hist.set(x, s.hist.get(x).append({ doc: d, by: "other" })),
             allowed: s.allowed.set(x, s.allowed.get(x).union(Set(e))),
             nextId: s.nextId + 1, nOther: s.nOther + 1,
             last: "other device writes " }
    }
  }
  // MainMenu "Enable Cloud Auto-Save" (local board or read-only)
  action initialSave = all {
    not(watcherReady), not(s.dialog), not(s.creating.active), s.nCreate < MAX_CREATE,
    s.ba == "" or not(canWrite(s, s.ba)),
    s' = (if (s.user == "") openDialog(s, "create") else initialSaveCore(s)).with("last", "Cloud Save")
  }
  action makeCopy = all {
    not(watcherReady), not(s.dialog), not(s.creating.active), s.nCreate < MAX_CREATE, s.ba != "",
    s' = (if (s.user == "") openDialog(s, "copy") else makeCopyCore(s)).with("last", "Make Copy")
  }
  // kozaneba.save_backup_as_new (console API): any kept backup row
  action openBackup = all {
    not(watcherReady), not(s.dialog), not(s.creating.active), s.nCreate < MAX_CREATE, s.user != "", s.backups.size() > 0,
    nondet row = s.backups.oneOf()
    val m = if (s.fix) s else s.with("subscribed", "")
    s' = startCreate(m, "backup", row.doc, s.anyoneW.get(row.ba)).with("last", "open backup of ")
  }
  action created = all { s.creating.active, s' = createRespond(s).with("last", "created") }
  action signOut = all { s.user != "", s.nSignOut < 1, s' = { ...s, user: "", nSignOut: s.nSignOut + 1, last: "signed out" } }
  action signIn = all {
    not(watcherReady), s.dialog, s.user == "",
    nondet who = Set("me", "guest").oneOf()
    s' = finishSignIn(s, who).with("last", "signed in as ")
  }
  action dismiss = all { not(watcherReady), s.dialog, s' = { ...s, dialog: false, ask: noAsk, intent: "", last: "do not save" } }
  action devMenuDialog = all { not(watcherReady), not(s.dialog), s.user == "", s' = { ...s, dialog: true, intent: "dev", last: "DevMenu Cloud Save" } }

  // The watcher's effect runs before any other event (user or network).
  // phys: the physics simulation can be switched on.
  // quiet: while a new board is being created, no other device writes and the
  // listener of the board being left delivers nothing (see README.md).
  // known: leave out the two orders already reported (README.md): the first
  // snapshot of a new board arriving after a save to it, and opening a backup
  // while an edit waits for the watcher.
  action stepAll(phys: bool, quiet: bool, known: bool): bool = any {
    watcher, physicsStep,
    all { not(watcherReady), any {
      edit, all { phys, physicsOn }, physicsOff, txn, reply, retryFire,
      all { not(quiet and s.creating.active), not(known and s.seen == -1 and lastIdx(s, s.ba) > 0), listen },
      all { not(quiet and s.creating.active), otherWrite },
      initialSave, makeCopy, all { not(known and s.changed), openBackup },
      all { not(known and s.changed and s.creating.kind == "backup"), created },
      signOut, signIn, dismiss, devMenuDialog
    } }
  }
  action stepWith(phys: bool, quiet: bool): bool = stepAll(phys, quiet, false)
  action step = stepWith(true, false)
  action stepNoPhysics = stepWith(false, false)
  action stepQuiet = stepWith(false, true)
  action stepPhysicsQuiet = stepWith(true, true)
  action stepRest = stepAll(false, true, true)
  // one board only: no Cloud Save, Make Copy or backup opening
  action stepOneBoard = all { not(s.creating.active), s.nCreate == 0, any {
    watcher, all { not(watcherReady), any {
      edit, txn, reply, retryFire, listen, otherWrite, signOut, signIn, dismiss, devMenuDialog
    } }
  } }

  // ---------- properties (see properties.md) ----------
  // A1
  val serverKeeps = not(s.serverLoss)
  // A2
  val localKeeps = not(s.localLoss)
  // B1
  val noCrossBoard = not(s.cross)
  // B2: an edit made on a board this tab has left is on that board, in its backup, or in a pending request for it
  pure def keptFor(m: Model, x: str, e: int): bool =
    (boardExists(m, x) and content(headDoc(m, x)).contains(e))
    or m.backups.exists(r => r.ba == x and content(r.doc).contains(e))
    or m.reqs.exists(r => r.ba == x and content(r.doc).contains(e))
  val leftBoardKeeps = s.mine.forall(e => {
    val x = s.editBoard.get(e)
    x == "" or x == s.ba or keptFor(s, x, e)
  })
  // B2'
  val somewhereKeeps = s.mine.forall(e =>
    content(s.local).contains(e) or BOARDS.exists(x => keptFor(s, x, e))
    or (s.creating.active and content(s.creating.doc).contains(e)))
  // C1
  val shownDone = s.status == "done" and not(s.fix and s.ba != "" and s.changed)
  // checked once the watcher's effect has run
  val doneIsStored = (not(watcherReady) and shownDone and s.ba != "") implies wasStored(s, s.ba, s.local)
  // C2 (LocalDraft.ts has_unsaved_work)
  val unloadWarns = s.ba != "" and (
    (s.fix and s.changed) or s.status == "uploading" or s.saveError or s.conflictBa == s.ba or s.retry == s.ba)
  val leaveIsSafe = (not(watcherReady) and s.ba != "" and not(unloadWarns)) implies wasStored(s, s.ba, s.local)
  // C3
  val noFalseConflict = not(s.falseConflictTxn) and not(s.falseConflictListen)
  val noFalseConflictTxn = not(s.falseConflictTxn)
  val noFalseConflictListen = not(s.falseConflictListen)
  val noFalseConflictClean = not(s.falseConflictClean)
  // a snapshot of a document this tab wrote itself is never a conflict
  val noConflictOnOwnWrite = not(s.conflictOnOwn)
  // C4, C5
  val noFork = not(s.forked)
  val intentKept = not(s.intentIgnored)
}
