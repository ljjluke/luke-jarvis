#!/usr/bin/env node
/**
 * sync-profile-preset.mjs —— 修正 profile 的 cordis.patch.yml 里**内联复制的旧 preset 文本**。
 *
 * 为什么需要（真实事故链）：
 *   DSH 0.2+ 的预设由 bundle patch（包内 cordis.patch.yml）声明，install 时 bundle 注册即可。
 *   但部分 profile 在早期手工复制/生成时，把 preset-jarvis-captain 的 persona prefix
 *   **内联进了 profile 自己的 cordis.patch.yml**，且是旧版文本：
 *       "Use agent_teams_* to create the team and dispatch tasks; … use agent_teams_reassign_task …"
 *   而 agent-teams 插件已在 v0.15.7 全部 disabled → 工具不存在。
 *   profile patch 的优先级高于 bundle → 模型被这段系统提示词指使去调不存在的工具
 *   → unknown tool "agent_teams_create_task" / "agent_teams_edit_plan" 死循环。
 *
 * 幂等修法：
 *   · 在 profile patch 中定位 `id: preset-jarvis-captain` 下的 `prefix: >-`…`complete: true` 块；
 *   · 若其内容仍是旧指引（含 "Use agent_teams_*" 或 "agent_teams_reassign_task to wake"），
 *     就用 bundle patch 中同名 preset 的**同一块**替换（bundle 版是修正后的单一事实源）；
 *   · 其它行（环境配置 / 模型 / 其它挂载）一字不动；写前备份。
 *   · --check 只报告不修改（doctor 用）。
 *
 * 用法：
 *   node scripts/sync-profile-preset.mjs [--profile <name>] [--home <dir>] [--check] [--dry-run]
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const argv = process.argv.slice(2)
const opt = (n, d = '') => { const i = argv.indexOf(`--${n}`); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d }
const has = (n) => argv.includes(`--${n}`)
const CHECK = has('check')
const DRY = has('dry-run')

const DSH_HOME = path.resolve(opt('home', process.env.DSH_HOME || path.join(os.homedir(), '.dsh')))
const PROFILES_DIR = path.join(DSH_HOME, 'profiles')
const BUNDLE_PATCH = path.join(PKG_ROOT, 'cordis.patch.yml')

const OLD_MARKERS = ['Use agent_teams_*', 'agent_teams_reassign_task to wake']
const PRESET_IDS = ['jarvis-captain', 'jarvis-org']

function readLines(p) {
  try { return fs.readFileSync(p, 'utf8').split('\n') } catch { return null }
}

/** 在 lines 中找 `- id: <presetId>` 之后、persona 的 prefix 块，返回 {start, end, body}。
 *  start = `prefix: >-` 行下标；end = `complete: true` 行下标（含）；body = start..end 闭区间。
 *  找不到返回 null。 */
function locatePersonaBlock(lines, presetId) {
  const anchor = lines.findIndex((l) => l.includes(`id: preset-${presetId}`) || new RegExp(`- id:\\s*${presetId}(\\s|$)`).test(l))
  if (anchor < 0) return null
  // `prefix: >-` 通常就在其后若干行的 plugins.persona.config 下
  let start = -1
  for (let i = anchor; i < Math.min(anchor + 80, lines.length); i++) {
    if (/^\s*prefix:\s*>?-?$/.test(lines[i]) || /^\s*prefix: >-/.test(lines[i])) { start = i; break }
  }
  if (start < 0) return null
  let end = -1
  for (let i = start + 1; i < Math.min(start + 200, lines.length); i++) {
    if (/^\s*complete:\s*true/.test(lines[i])) { end = i; break }
  }
  if (end < 0) return null
  return { start, end, body: lines.slice(start, end + 1) }
}

function main() {
  if (!fs.existsSync(BUNDLE_PATCH)) {
    console.log(`[skip] 包内 cordis.patch.yml 不存在：${BUNDLE_PATCH}`)
    return 0
  }
  let names = []
  try { names = fs.readdirSync(PROFILES_DIR) } catch { /* 无 profile */ }
  const picked = opt('profile') ? [opt('profile')] : names
  const bundleLines = readLines(BUNDLE_PATCH)
  let changed = 0
  let stale = 0

  for (const name of picked) {
    const file = path.join(PROFILES_DIR, name, 'cordis.patch.yml')
    const lines = readLines(file)
    if (!lines) continue

    let fileChanged = false
    for (const presetId of PRESET_IDS) {
      const profBlk = locatePersonaBlock(lines, presetId)
      const bundleBlk = locatePersonaBlock(bundleLines, presetId)
      if (!profBlk || !bundleBlk) continue
      const profText = profBlk.body.join('\n')
      if (!OLD_MARKERS.some((m) => profText.includes(m))) continue   // 已是新文本 → 幂等跳过
      stale++
      const bundleText = bundleBlk.body.join('\n')
      if (!OLD_MARKERS.some((m) => bundleText.includes(m)) && /TEAM MECHANISM|jarvis_dispatch_task/.test(bundleText)) {
        // 替换 [start, end] 闭区间
        const replaced = lines.slice(0, profBlk.start).concat(bundleBlk.body, lines.slice(profBlk.end + 1))
        if (!CHECK && !DRY) {
          const bk = file + '.bak-preset-sync-' + new Date().toISOString().replace(/[-:T.]/g, '').slice(0, 15)
          try { fs.copyFileSync(file, bk) } catch { /* 备份失败不阻断 */ }
          fs.writeFileSync(file, replaced.join('\n'))
        }
        fileChanged = true
        console.log(`${CHECK ? '[would fix]' : '[fixed]'} ${file} · preset-${presetId} persona（旧 agent_teams_* 指引 → bundle 修正版${CHECK ? '' : '，已备份'}）`)
      } else {
        console.log(`[warn] ${file} · preset-${presetId} 是旧指引，但 bundle 版也非修正版——请人工核对`)
      }
    }
    if (fileChanged) changed++
  }

  if (!stale) { console.log('[ok] profile 的内联 preset persona 均为修正版（无需修改）'); return 0 }
  if (CHECK) return 1   // doctor 用：返回非零表示"存在待修"
  return 0
}

process.exit(main())
