#!/usr/bin/env node
/**
 * sync-profile-preset.mjs —— 修正 profile 的 cordis.patch.yml 里**内联复制的旧 preset**。
 *
 * 两个根因，本脚本都治：
 *   【A · 重复注册】DSH 0.2+ 的预设由 bundle patch（包内 cordis.patch.yml）声明，install 即注册。
 *     但部分 profile 在早期手工复制/生成时，把 preset-jarvis-captain **整块内联**进 profile 的
 *     cordis.patch.yml → 合成后同一 id 注册两次。DSH 注册器对重复 id **直接抛错**
 *     （dsh-agent-preset-registry: `Duplicate agent preset: <id>`）→ 第二个注册失败。
 *     这是"unknown tool"死循环背后更根本的问题（内联那份还是旧文本，且重复注册本身就会失败）。
 *     修法：bundle 已声明该 preset 时，删除 profile 内联的同名 `- insert:` 整块（bundle 这份是单一事实源）。
 *   【B · 旧 persona 文本】内联副本若未被删（bundle 没声明该 preset 的情况），其 persona 可能是旧版
 *     含 "Use agent_teams_*" 指引 → 用 bundle 同名 preset 的修正块替换。
 *
 * 幂等 / 安全：
 *   · 只删除「bundle patch 已声明同名 preset」的内联块——bundle 没有的绝不动；
 *   · 只替换「bundle 版是修正版」的 persona——bundle 也旧就只告警；
 *   · 写前备份；--check 只报告（退出码 1 = 待修，供 doctor 用）。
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

/** bundle patch 是否声明了某 preset 的注册行（`id: preset-<presetId>`）。 */
function bundleDeclares(presetId) {
  return new RegExp(`- id: preset-${presetId}(\\s|$)`).test(
    (() => { try { return fs.readFileSync(BUNDLE_PATCH, 'utf8') } catch { return '' } })()
  )
}

/** 找 profile 里某个 preset 的**整块注册**：从顶格 `- insert:`（其下第一行是 `- id: preset-<id>`）
 *  到下一个顶格序列项（`- ` / `#`）。返回 {start, end}（end 不含）。找不到返回 null。 */
function locatePresetRegistration(lines, presetId) {
  for (let i = 0; i < lines.length; i++) {
    if (lines[i] === '- insert:' || lines[i] === '- insert:') {
      // 其下若干行内出现 `- id: preset-<presetId>`
      for (let k = i + 1; k < Math.min(i + 5, lines.length); k++) {
        if (new RegExp(`- id: preset-${presetId}(\\s|$)`).test(lines[k])) {
          // 找块尾：下一个顶格 `- ` 或 `# `
          let end = lines.length
          for (let j = k + 1; j < lines.length; j++) {
            if (lines[j].startsWith('- ') || lines[j].startsWith('# ')) { end = j; break }
          }
          return { start: i, end }
        }
      }
    }
  }
  return null
}

/** persona prefix 块（用于旧的按块替换逻辑）。 */
function locatePersonaBlock(lines, presetId) {
  const anchor = lines.findIndex((l) => new RegExp(`- id: preset-${presetId}(\\s|$)`).test(l))
  if (anchor < 0) return null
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

function backup(file) {
  const bk = file + '.bak-preset-sync-' + new Date().toISOString().replace(/[-:T.]/g, '').slice(0, 15)
  try { fs.copyFileSync(file, bk) } catch { /* 备份失败不阻断 */ }
  return bk
}

function main() {
  if (!fs.existsSync(BUNDLE_PATCH)) {
    console.log(`[skip] 包内 cordis.patch.yml 不存在：${BUNDLE_PATCH}`)
    return 0
  }
  let names = []
  try { names = fs.readdirSync(PROFILES_DIR) } catch { /* 无 profile */ }
  const picked = opt('profile') ? [opt('profile')] : names
  // 只处理真实 profile（跳过聚合目录与备份/回滚 profile）
  const bundleLines = readLines(BUNDLE_PATCH) || []
  let pending = 0

  for (const name of picked) {
    if (opt('profile') ? false : /^(node_modules|.*\.bak-.*|.*\.rollback-.*)$/.test(name)) continue
    const file = path.join(PROFILES_DIR, name, 'cordis.patch.yml')
    const lines = readLines(file)
    if (!lines) continue
    let changed = false

    // ── A. 消除重复注册：bundle 已声明的 preset，删 profile 内联整块
    let work = lines
    for (const presetId of PRESET_IDS) {
      if (!bundleDeclares(presetId)) continue
      const reg = locatePresetRegistration(work, presetId)
      if (!reg) continue
      pending++
      const preview = work.slice(reg.start, Math.min(reg.start + 6, reg.end)).join(' | ')
      if (!CHECK && !DRY) {
        backup(file)
        work = work.slice(0, reg.start).concat(work.slice(reg.end))
        fs.writeFileSync(file, work.join('\n'))
      }
      changed = true
      console.log(`${CHECK ? '[would remove]' : '[removed]'} ${file} · preset-${presetId} 内联整块（bundle 已声明，重复注册会被 DSH 拒绝）  ${preview.slice(0, 60)}...`)
    }

    // ── B. 残留内联（bundle 没声明的情况）：旧 persona 文本 → bundle 修正版
    for (const presetId of PRESET_IDS) {
      if (bundleDeclares(presetId)) continue   // 已被 A 处理（bundle 有就删内联）
      const profBlk = locatePersonaBlock(work, presetId)
      const bundleBlk = locatePersonaBlock(bundleLines, presetId)
      if (!profBlk || !bundleBlk) continue
      if (!OLD_MARKERS.some((m) => profBlk.body.join('\n').includes(m))) continue
      pending++
      if (!CHECK && !DRY) {
        backup(file)
        work = work.slice(0, profBlk.start).concat(bundleBlk.body, work.slice(profBlk.end + 1))
        fs.writeFileSync(file, work.join('\n'))
      }
      changed = true
      console.log(`${CHECK ? '[would fix]' : '[fixed]'} ${file} · preset-${presetId} persona（旧 agent_teams_* → bundle 修正版）`)
    }
    if (changed && CHECK) { /* 已打印 */ }
  }

  if (!pending) { console.log('[ok] profile 的 preset 注册与 bundle 一致（无重复、无旧文本）'); return 0 }
  if (CHECK) return 1
  return 0
}

process.exit(main())
