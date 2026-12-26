#!/usr/bin/env bash
# 保存の Quint モデル（save.qnt）を検査する。構成ごとに決まった seed で乱択し
# （quint run、Rust の評価器、1 スレッド）、崩れた性質の組を下の表の期待と比べる。
# 違えば 1 で終わる。修正前（3ffb7b1）で崩れるはずの性質が崩れなくなったとき、
# 変異（M で始まる構成）で反例が出なくなったときも 1 で終わる。
#
#   ./check.sh            既定の構成（CI が回す。手元で約 1 分半）
#   ./check.sh all        既定の構成と、重い構成（H で始まる。本数の多い乱択など）
#   ./check.sh verify     Apalache の有界検査（V で始まる。Java が要る。1 本に約 2 分）
#   ./check.sh Q1 M4      構成を名前で選ぶ（修正前・修正後の両方を回す）
#
# Quint は 0.35.0 に固定する。起動の仕方は環境変数 QUINT で変えられる
# （既定: npx -y @informalsystems/quint@0.35.0）。Rust の評価器と Apalache は、
# 初めて使うときに Quint が ~/.quint に取ってくる。
set -uo pipefail
cd "$(dirname "$0")"

read -r -a QUINT_CMD <<< "${QUINT:-npx -y @informalsystems/quint@0.35.0}"
SEED=0x2026

# 性質の短い名前と、save.qnt の定義。並びは表の並び。
PROPS=(
  "A1 serverKeeps"            # サーバに載った編集が後の書き込みで消えない
  "A2 localKeeps"             # 手元の自分の編集が通知・応答で黙って消えない
  "B1 noCrossBoard"           # 別の盤面に混ざらない
  "B2 leftBoardKeeps"         # 離れた盤面の編集が、その盤面のサーバ・控え・処理中の要求に残る
  "B2w somewhereKeeps"        # B2 の弱い形（どこかには残る）
  "C1 doneIsStored"           # 完了の表示はサーバにある内容に対してだけ
  "C2 leaveIsSafe"            # 離脱の確認が出ないなら、サーバにある
  "C3t noFalseConflictTxn"    # 理由の無い競合（保存の側）
  "C3n noFalseConflictClean"  # 理由の無い競合（通知の側、何も送っていないタブ）
  "C3o noConflictOnOwnWrite"  # 自分が書いた版の通知を競合にしない
  "C3w noFalseConflictListen" # 理由の無い競合（通知の側、緩い形。参考）
  "C4 noFork"                 # サインインで頼んでいない盤面を作らない
  "C5 intentKept"             # 頼んだ操作がサインインの後に行われる
)

# 乱択の構成: 名前|側|init|step|本数|手数|組|期待（崩れる性質。無ければ -）|説明
# 側: 前 = 修正前（3ffb7b1）、後 = 修正後（#159 の後）、変異 = 修正後から直しを 1 つ外したもの
SIMS='
Q1|前|initMain|stepQuiet|10000|30|light|A1 A2 B1 B2 B2w C1 C2 C3t C3n C3o C3w C4 C5|静か（作成を待つ間は他の端末が書かず、離れる盤面の通知も届かない）
Q1|後|initFix|stepQuiet|10000|30|light|B2 B2w C3n C3w|
Q2|前|initMain|stepRest|10000|30|light|A1 A2 B1 B2 B2w C1 C2 C3t C3n C3o C3w C4 C5|既知を除く（Q1 から、新しい盤面の最初の通知が保存より後に届く並びと、未送信の編集を残して控えを開く並びを除く）
Q2|後|initFix|stepRest|10000|30|light|B2 C3w|
Q3|前|initMain|step|10000|30|light|A1 A2 B1 B2 B2w C1 C2 C3t C3n C3o C3w C4 C5|全部（物理演算と、作成を待つ間の通知・他の端末の書き込みも入れる）
Q3|後|initFix|step|10000|30|light|B1 B2 B2w C3n C3w|
Q4|前|initMainAck|stepOneBoard|10000|30|light|A2 B2w C1 C2 C3n C3w C4|盤面 1 つで、保存は書けたのに一時的なエラーが返る出来事を入れる
Q4|後|initFixAck|stepOneBoard|10000|30|light|C3n C3w|
M4|変異|initFixAckMut|stepOneBoard|10000|30|light|A2 C3t C3n C3o C3w|Q4 の修正後から「一時的なエラーなら自分の版の記録を残す」を外した変異
Q5|前|initMainAck|stepRest|10000|30|light|A1 A2 B1 B2 B2w C1 C2 C3t C3n C3o C3w C4 C5|Q2 に、保存は書けたのに一時的なエラーが返る出来事を入れる
Q5|後|initFixAck|stepRest|10000|30|light|B2 C3n C3w|
M5|変異|initFixAckMut|stepRest|10000|30|light|A2 B2 C3t C3n C3o C3w|Q5 の修正後から同じ直しを外した変異
H1|前|initMain|stepQuiet|100000|30|heavy|A1 A2 B1 B2 B2w C1 C2 C3t C3n C3o C3w C4 C5|Q1 を 10 万本に
H1|後|initFix|stepQuiet|100000|30|heavy|B2 B2w C1 C3n C3w|
H2|前|initMainCollide|stepQuiet|10000|30|heavy|A1 A2 B1 B2 B2w C1 C2 C3t C3n C3o C3w C4 C5|Q1 で、他の端末がこのタブと同じ版番号を選べる
H2|後|initFixCollide|stepQuiet|10000|30|heavy|B2 B2w C3n C3w|
H3|前|initMain|stepPhysicsQuiet|10000|30|heavy|A1 A2 B1 B2 B2w C1 C2 C3t C3n C3o C3w C4 C5|Q1 に物理演算を入れる
H3|後|initFix|stepPhysicsQuiet|10000|30|heavy|B2 B2w C3n C3w|
H4|後|initFixStrict|stepQuiet|10000|30|heavy|B2 B2w C3n C3w|Q1 の修正後に仕様の別案（自動バックアップが無効なら、盤面を離れるときの控えも残さない）
'

# 有界検査の構成: 名前|側|init|step|深さ|性質（式）|期待（violation / none）|説明
VERIFIES='
V4|後|initFixAck|stepOneBoard|5|noConflictOnOwnWrite and noFalseConflictTxn|none|Q4 の修正後で、自分の版の通知と保存の側の理由の無い競合が深さ 5 までに無い
V4|変異|initFixAckMut|stepOneBoard|5|noConflictOnOwnWrite|violation|M4 の変異で、5 手の反例（編集・保存・書けたのにエラー・応答・自分の版の通知で競合）
'

code_of() { local p; for p in "${PROPS[@]}"; do [ "${p#* }" = "$1" ] && { echo "${p%% *}"; return; }; done; }
canon() { # 性質の短い名前の並びを、表の並びに揃える
  local out="" p c
  for p in "${PROPS[@]}"; do c=${p%% *}; case " $* " in *" $c "*) out="$out $c";; esac; done
  echo "${out# }"
}

mode=default; picks=()
for a in "$@"; do
  case "$a" in all) mode=all;; verify) mode=verify;; *) picks+=("$a");; esac
done
selected() { # 名前 組
  if [ "${#picks[@]}" -gt 0 ]; then local p; for p in "${picks[@]}"; do [ "$p" = "$1" ] && return 0; done; return 1; fi
  case "$mode" in default) [ "$2" = light ];; all) [ "$2" != verify ];; verify) [ "$2" = verify ];; esac
}

witnesses=(); for p in "${PROPS[@]}"; do witnesses+=("not(${p#* })"); done
bad=0; rows=(); t_all=$(date +%s)

while IFS='|' read -r name side init step samples steps group expect desc; do
  [ -z "$name" ] && continue
  selected "$name" "$group" || continue
  t0=$(date +%s)
  log=$("${QUINT_CMD[@]}" run save.qnt --backend=rust --n-threads=1 --seed="$SEED" \
        --init="$init" --step="$step" --max-samples="$samples" --max-steps="$steps" \
        --verbosity=2 --witnesses "${witnesses[@]}" 2>&1)
  status=$?
  t1=$(date +%s)
  broken=(); counts=(); seen=0
  while read -r def n; do
    c=$(code_of "$def"); seen=$((seen + 1))
    if [ "$n" -gt 0 ]; then broken+=("$c"); counts+=("$c=$n"); fi
  done < <(printf '%s\n' "$log" | sed -n 's/^not(\([A-Za-z]*\)) was observed in \([0-9]*\) trace.*/\1 \2/p')
  got=$(canon "${broken[@]+"${broken[@]}"}"); [ -z "$got" ] && got=-
  want=$(canon $expect); [ -z "$want" ] && want=-
  mark=""
  if [ "$seen" != "${#PROPS[@]}" ]; then
    mark=" !! quint run の出力を読めなかった（終了コード $status）"
    printf '%s\n' "$log" | grep -v '^Warning' | tail -n 20
    bad=1
  elif [ "$got" != "$want" ]; then
    mark=" !! 期待と違う（期待: $want）"; bad=1
  fi
  echo "■ $name $side（$init / $step、$samples 本 × $steps 手、seed $SEED）: 崩れた性質 $got、$((t1 - t0)) 秒${mark}"
  [ "${#counts[@]}" -gt 0 ] && echo "  本数: ${counts[*]}"
  rows+=("| $name | $side | $got |${mark}")
done <<< "$SIMS"

while IFS='|' read -r name side init step depth inv expect desc; do
  [ -z "$name" ] && continue
  selected "$name" verify || continue
  t0=$(date +%s)
  log=$("${QUINT_CMD[@]}" verify save.qnt --init="$init" --step="$step" --invariant="$inv" \
        --max-steps="$depth" --verbosity=2 2>&1)
  status=$?
  t1=$(date +%s)
  if [ "$status" = 0 ]; then got=none
  elif printf '%s\n' "$log" | grep -q '\[violation\]'; then got=violation
  else got="error"; fi
  mark=""
  if [ "$got" = error ]; then
    mark=" !! quint verify が失敗した（終了コード $status）"
    printf '%s\n' "$log" | grep -v '^Warning' | tail -n 20
    bad=1
  elif [ "$got" != "$expect" ]; then
    mark=" !! 期待と違う（期待: $expect）"; bad=1
  fi
  echo "■ $name $side（$init / $step、深さ $depth、$inv）: $got、$((t1 - t0)) 秒${mark}"
  if [ "$got" = violation ]; then
    printf '%s\n' "$log" | grep -o 'last: "[^"]*"' | sed 's/^/  /'
  fi
  rows+=("| $name | $side | $got（深さ $depth） |${mark}")
done <<< "$VERIFIES"

echo
echo "| 構成 | 側 | 崩れた性質 |"
echo "|---|---|---|"
for r in "${rows[@]+"${rows[@]}"}"; do echo "$r"; done
echo
echo "全体 $(( $(date +%s) - t_all )) 秒"
if [ "${#rows[@]}" = 0 ]; then echo "構成が 1 つも選ばれなかった"; exit 1; fi
exit "$bad"
