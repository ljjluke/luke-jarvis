#!/bin/bash
# relink-profiles.sh —— 把仓库文件硬链接到各 profile 的 node_modules/luke-jarvis。
#
# 为什么需要（真实事故链）：
#   同 inode 文件"改仓库 = 改运行时"的前提是**硬链接存在**。
#   但以下两种情况会让链接静默失效，改仓库不生效，用户看到的还是旧的：
#     ① 编辑器/脚本用「写临时文件 + rename」原子保存 → 替换了 inode，旧链接指向孤儿；
#     ② 新增文件（新脚本/新测试）不会自动出现在 profile —— 只链接已存在的对应路径。
#   本次事故中：webui HTML 断链（links=1）、新脚本 sync-profile-preset.mjs 完全缺失
#   → 改了半天，线上跑的还是旧内容。手工 ln 三次才排查到。
#
# 用法（在 10.21.10.255 上以 root 运行）：
#   bash scripts/relink-profiles.sh [--repo <dir>] [--dry-run]
# 行为：
#   · 遍历仓库里每个被跟踪的文件（git ls-files），为每个 profile 建立/修复硬链接；
#   · 已正确链接（同 inode）→ 跳过；缺失或断链 → ln -f；
#   · 目标目录不存在则 mkdir -p（scripts/、test/ 等新目录）；
#   · 报告每处修复，并以链接数/ inode 复核。
#   · 不删除 profile 里任何不在仓库中的文件（不改动运行时私有产物）。
set -u
REPO="/root/luke-jarvis-remote"
DRY=0
while [ $# -gt 0 ]; do
  case "$1" in
    --repo) REPO="$2"; shift 2;;
    --dry-run) DRY=1; shift;;
    *) shift;;
  esac
done
PROFILES_DIR="${DSH_HOME:-/root/.dsh}/profiles"
[ -d "$REPO" ] || { echo "repo 不存在: $REPO" >&2; exit 1; }

cd "$REPO" || exit 1
# 只镜像 git 跟踪的文件（排除 .git、忽略产物）
FILES=$(git ls-files)
FIXED=0; OK=0; SKIP=0

for prof in "$PROFILES_DIR"/*; do
  [ -d "$prof" ] || continue
  base=$(basename "$prof")
  # 跳过：node_modules 聚合目录、备份/回滚 profile（web.bak-* / web.rollback-* / *.bak-*）
  case "$base" in
    node_modules|*.bak-*|*.rollback-*|*bak*|*rollback*) continue;;
  esac
  dest="$prof/node_modules/luke-jarvis"
  [ -d "$dest" ] || continue
  # 该 profile 是否真的装了 luke-jarvis
  [ -f "$dest/package.json" ] || continue
  echo "== profile: $base"
  for rel in $FILES; do
    src="$REPO/$rel"
    [ -f "$src" ] || continue
    tgt="$dest/$rel"
    if [ -e "$tgt" ]; then
      si=$(stat -c '%i' "$src"); ti=$(stat -c '%i' "$tgt")
      if [ "$si" = "$ti" ]; then OK=$((OK+1)); continue; fi
      if [ $DRY -eq 1 ]; then echo "  [would relink] $rel"; FIXED=$((FIXED+1)); continue; fi
      ln -f "$src" "$tgt" && echo "  [relinked] $rel" && FIXED=$((FIXED+1))
    else
      if [ $DRY -eq 1 ]; then echo "  [would create] $rel"; FIXED=$((FIXED+1)); continue; fi
      mkdir -p "$(dirname "$tgt")"
      ln "$src" "$tgt" && echo "  [created] $rel" && FIXED=$((FIXED+1))
    fi
  done
done

echo "----"
echo "relinked/created=$FIXED  already-linked=$OK  $( [ $DRY -eq 1 ] && echo '(dry-run: 未写盘)')"
[ $FIXED -eq 0 ] && echo "全部已正确链接" || true
