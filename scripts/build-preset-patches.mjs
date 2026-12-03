#!/usr/bin/env node
/**
 * build-preset-patches.mjs — 把 preset/*.yml（agent-plane 行列表）生成为
 * DSH 可注册的 `@deepseek-ai/dsh-agent-preset` patch 文件（presets/*.patch.yml）。
 *
 * 为什么需要：DSH 0.2+ 不再自动发现 ~/.dsh/.agent-presets，预设必须在 profile 的
 * cordis.patch.yml 里用 `- insert:` + dsh-agent-preset 行显式注册；把这一步做成
 * 可生成、可校验的文件，安装时就不需要用户手工拼 YAML。
 *
 * 单一事实源 = preset/agent.cordis.yml / preset/jarvis-captain.cordis.yml。
 * 生成物 = presets/jarvis-org.patch.yml / presets/jarvis-captain.patch.yml
 *          + cordis.patch.yml 的 `presets:auto` 区（bundle 自带预设声明，装插件=装预设）。
 * 用法：node scripts/build-preset-patches.mjs [--check]
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
const require = createRequire(import.meta.url)

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const CHECK = process.argv.includes('--check')

const SPECS = [
  {
    src: 'preset/agent.cordis.yml',
    meta: 'preset/preset.yml',
    out: 'presets/jarvis-org.patch.yml',
    id: 'jarvis-org',
    name: '贾维斯数字员工公司',
    order: 20,
    fallbackDescription: '完整公司预设：Jarvis 人设 + jarvis_* 工具 + agent-teams + 技能/ponder。',
  },
  {
    src: 'preset/jarvis-captain.cordis.yml',
    meta: '',
    out: 'presets/jarvis-captain.patch.yml',
    id: 'jarvis-captain',
    name: '贾维斯 Captain（严格·顶层只派发）',
    order: 21,
    fallbackDescription: '严格顶层预设：无 bash / edit / write / subagent，顶层只能建队派活。',
  },
]

/**
 * 预设插件引用可解析性校验（v0.16.12 根治）。
 *
 * 事故：preset/agent.cordis.yml 里有两个装不上的引用
 *   · '@deepseek-ai/dsh-workflow-worker-thread' —— 包里根本没有这个包
 *   · '@deepseek-ai/dsh-tool-subagent-control/list-agents' —— 该包 exports 未导出此子路径
 * → DSH 启动时 jarvis-core **整个插件激活失败**（只有一行 warning）→ 39 个 jarvis_* 工具
 *   全部静默消失 → jarvis_dispatch_task "aborted before dispatch"，成员会话建不出来。
 * 单测全绿（不跑 DSH 插件加载），只有真实部署才暴露 —— 所以在**构建期**挡死。
 *
 * 解析基准必须是部署环境（repo 自身没有 node_modules）：profile/node_modules → 全局 dsh → repo。
 */
let selectedProfiles = []
function validatePluginRefs() {
  const problems = []
  const dshHome = String(process.env.DSH_HOME || path.join(os.homedir(), '.dsh'))
  const bases = []
  try {
    // ⚠️ 只校验「当前实际使用的 profile」——扫描所有 profile 会被旧备份（如
    //   web.rollback-*）里残留的包误导（实证：worker-thread 只在 rollback 备份里有，
    //   当前 web 没有，但扫全部 profile 时校验通过 → 放行了必然失败的引用）。
    const profs = fs.readdirSync(path.join(dshHome, 'profiles'))
      .filter((p) => p !== 'node_modules' && !p.startsWith('.'))
    const target = String(process.env.JARVIS_VERIFY_PROFILE || 'web').trim() || 'web'
    const picked = profs.includes(target) ? [target] : profs.filter((p) => !/rollback|bak|\.bak/i.test(p))
    for (const p of picked) {
      const nm = path.join(dshHome, 'profiles', p, 'node_modules')
      if (fs.existsSync(nm)) bases.push(nm)
    }
    selectedProfiles = picked
  } catch { /* 无 profiles 目录 */ }
  // 全局 dsh 安装（本机形态：~/.nvm/versions/node/vX/lib/node_modules/@deepseek-ai/dsh/node_modules）
  try {
    const nvmRoot = path.join(os.homedir(), '.nvm', 'versions', 'node')
    for (const v of fs.readdirSync(nvmRoot)) {
      const g = path.join(nvmRoot, v, 'lib', 'node_modules', '@deepseek-ai', 'dsh', 'node_modules')
      if (fs.existsSync(g)) bases.push(g)
      const g2 = path.join(nvmRoot, v, 'lib', 'node_modules')
      if (fs.existsSync(g2)) bases.push(g2)
    }
  } catch { /* 无 nvm */ }
  bases.push(ROOT)

  for (const spec of SPECS) {
    const srcPath = path.join(ROOT, spec.src)
    let text = ''
    try { text = fs.readFileSync(srcPath, 'utf8') } catch { continue }
    // 逐行状态机：`- id: X` 之后直到下一个 `- id:` 之间出现的第一个 `name: Y`。
    const rows = []
    let cur = null
    for (const ln of text.split('\n')) {
      const mi = ln.match(/^\s*-\s*id:\s*(\S+)/)
      if (mi) { cur = { id: mi[1], name: null }; rows.push(cur); continue }
      if (cur && cur.name === null) {
        const mn = ln.match(/^\s+name:\s*['"]?([^'"\n]+)['"]?\s*$/ )
        if (mn) cur.name = mn[1].trim()
      }
    }
    for (const { id, name } of rows) {
      if (!name || name.startsWith('cordis:')) continue
      if (!/^[@a-zA-Z0-9]/.test(name)) continue
      let ok = false
      let lastCode = ''
      for (const base of bases) {
        try { require.resolve(name, { paths: [base] }); ok = true; break } catch (e) { lastCode = String((e && e.code) || e) }
      }
      if (!ok) problems.push({ src: spec.src, id, name, code: lastCode })
    }
  }
  // ── 模板变量白名单（v0.16.13）──
  // DSH 的 system-prompt 只注册 provider / model；写别的会让该预设的每个会话首轮报错退出
  //   （实证：persona 里写 {{cwd}} → "unknown prompt variable" → 成员 0 次工具调用即结束）。
  const ALLOWED_VARS = new Set(['provider', 'model'])
  for (const spec of SPECS) {
    let text = ''
    try { text = fs.readFileSync(path.join(ROOT, spec.src), 'utf8') } catch { continue }
    const badVars = []
    let lineNo = 0
    for (const ln of text.split('\n')) {
      lineNo += 1
      if (ln.trim().startsWith('#')) continue // 注释不参与模板渲染
      for (const m2 of ln.matchAll(/\{\{([a-zA-Z_][a-zA-Z0-9_]*)\}\}/g)) {
        if (!ALLOWED_VARS.has(m2[1])) badVars.push({ v: m2[1], line: lineNo })
      }
    }
    for (const b of badVars) {
      problems.push({
        src: spec.src,
        id: '(persona/section)',
        name: '{{' + b.v + '}}',
        code: 'UNKNOWN_PROMPT_VARIABLE(line ' + b.line + ', only provider/model)',
      })
    }
  }
  return problems
}

const INDENT = ' '.repeat(10)

function readPresetMeta(file) {
  if (!file) return {}
  try {
    const text = fs.readFileSync(path.join(ROOT, file), 'utf8')
    const pick = (key) => {
      const m = text.match(new RegExp(`^${key}:\\s*(.+)$`, 'm'))
      return m ? m[1].trim().replace(/^['"]|['"]$/g, '') : ''
    }
    return { name: pick('name'), description: pick('description') }
  } catch {
    return {}
  }
}

/**
 * 把 agent-plane 行列表拆成「行块」，并丢掉三类由**根 patch**（cordis.patch.yml）
 * 已经挂载的行——否则「根挂载 + 预设挂载」会把同一个插件挂两次：
 *   - luke-jarvis（根 patch 的 jarvis-core）
 *   - @nanmicoder/dsh-agent-teams（根 patch 的 agent-teams-patch，含 memberMaxDepth: 2）
 * 需要「预设内自挂」的部署（profile 忽略根 insert 的已知边界）请用手工预设文件
 * preset/*.yml（它们保留完整行），不要用本生成物。
 */
const ROOT_MOUNTED = new Set(['luke-jarvis', '@nanmicoder/dsh-agent-teams'])

function splitRowBlocks(text) {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const blocks = []
  let current = null
  let pendingComments = []
  for (const line of lines) {
    if (/^- id:/.test(line)) {
      if (current) blocks.push(current)
      current = { lines: [...pendingComments, line] }
      pendingComments = []
    } else if (current) {
      current.lines.push(line)
    } else {
      pendingComments.push(line)
    }
  }
  if (current) blocks.push(current)
  return { blocks, trailing: pendingComments }
}

function rowName(block) {
  const m = block.lines.join('\n').match(/^\s+name:\s*['"]?([^'"\n]+)['"]?\s*$/m)
  return m ? m[1].trim() : ''
}

function presetRows(text) {
  const { blocks, trailing } = splitRowBlocks(text)
  const kept = []
  for (const block of blocks) {
    const name = rowName(block)
    if (name && ROOT_MOUNTED.has(name)) {
      // 该行块由根 patch 挂载：丢弃它，并把紧邻其上的注释/空行一并清掉（避免留下
      // "必须挂 luke-jarvis" 却看不到该行的悬空注释）。
      const prev = kept[kept.length - 1]
      if (prev) {
        while (prev.lines.length) {
          const last = prev.lines[prev.lines.length - 1].trim()
          if (last === '' || last.startsWith('#')) prev.lines.pop()
          else break
        }
      }
      continue
    }
    kept.push(block)
  }
  return kept.map((b) => b.lines.join('\n')).join('\n') + (trailing.length ? '\n' + trailing.join('\n') : '')
}

function yamlBlockScalarBody(text, indent) {
  return String(text).split(/\r?\n/).map((l) => (l ? `${indent}${l}` : '')).join('\n')
}

function build(spec) {
  const srcPath = path.join(ROOT, spec.src)
  const rawRows = presetRows(fs.readFileSync(srcPath, 'utf8'))
  const rows = rawRows.split('\n')
  const meta = readPresetMeta(spec.meta)
  const name = meta.name || spec.name
  const description = meta.description || spec.fallbackDescription
  const indented = rows.map((line) => (line ? INDENT + line : '')).join('\n').replace(/\n+$/, '')
  return [
    '# AUTO-GENERATED — do not edit by hand.',
    `# Source: ${spec.src}${spec.meta ? ` + ${spec.meta}` : ''}`,
    '# Regenerate: node scripts/build-preset-patches.mjs',
    '#',
    '# 用途：把随包分发的 agent 预设声明成 DSH 可注册的行。DSH 0.2 起预设必须由',
    '#       bundle patch 用 @deepseek-ai/dsh-agent-preset 行声明（~/.dsh/.agent-presets 已废弃）。',
    '# 用法：①随包生效——本文件内容已同步进 cordis.patch.yml 的 presets:auto 区，装插件即注册；',
    '#       ②手动兜底——把下面的 - insert: 条目追加到目标 profile 的 cordis.patch.yml。',
    '# 去重：luke-jarvis / @nanmicoder/dsh-agent-teams 由根 patch（cordis.patch.yml）挂载，',
    '#       本文件不再重复挂载（否则同一插件挂两次）。',
    '- insert:',
    `    - id: preset-${spec.id}`,
    "      name: '@deepseek-ai/dsh-agent-preset'",
    '      config:',
    `        id: ${spec.id}`,
    `        name: ${JSON.stringify(name)}`,
    '        description: >-',
    yamlBlockScalarBody(description, '          '),
    `        order: ${spec.order}`,
    '        plugins:',
    indented,
    '',
  ].join('\n')
}

/** 从 presets/*.patch.yml 内容里取出纯 insert 块（去掉 AUTO-GENERATED 头注释）。 */
function insertSection(content) {
  const lines = content.split('\n')
  const start = lines.findIndex((l) => l.startsWith('- insert:'))
  return start === -1 ? '' : lines.slice(start).join('\n').trimEnd() + '\n'
}

const AUTO_START = '# >>> presets:auto（由 scripts/build-preset-patches.mjs 生成，勿手改）'
const AUTO_END = '# <<< presets:auto'

/** 把两组 insert 块写进 bundle patch（cordis.patch.yml）的 auto 区，保证一条
 *  `dsh plugin add luke-jarvis` 就同时挂上插件与预设（DSH 规范：预设由 bundle patch 声明）。 */
function syncBundlePatch(sections) {
  const file = path.join(ROOT, 'cordis.patch.yml')
  const body = [AUTO_START, ...sections.map((s) => s.trimEnd()), AUTO_END].join('\n') + '\n'
  const current = fs.readFileSync(file, 'utf8')
  const from = current.indexOf(AUTO_START)
  const to = current.indexOf(AUTO_END)
  if (from === -1 || to === -1 || to < from) throw new Error('cordis.patch.yml 缺少 presets:auto 标记区')
  const next = current.slice(0, from) + body + current.slice(to + AUTO_END.length + 1)
  return { file, current, next }
}

let failed = false
const built = []
for (const spec of SPECS) {
  const outPath = path.join(ROOT, spec.out)
  const content = build(spec)
  built.push({ spec, outPath, content })
  if (!CHECK) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true })
    fs.writeFileSync(outPath, content)
    console.log(`written: ${spec.out} (${content.split('\n').length - 1} lines)`)
  }
}

const { file: bundleFile, current: bundleCur, next: bundleNext } = syncBundlePatch(built.map((b) => insertSection(b.content)))
if (CHECK) {
  for (const { spec, outPath, content } of built) {
    let current = ''
    try { current = fs.readFileSync(outPath, 'utf8') } catch { /* missing counts as drift */ }
    if (current !== content) {
      console.error(`DRIFT: ${spec.out} 与 ${spec.src} 不一致——运行 node scripts/build-preset-patches.mjs 重新生成`)
      failed = true
    } else {
      console.log(`OK: ${spec.out}`)
    }
  }
  if (bundleCur !== bundleNext) {
    console.error('DRIFT: cordis.patch.yml 的 presets:auto 区与 presets/*.patch.yml 不一致——运行 node scripts/build-preset-patches.mjs 重新生成')
    failed = true
  } else {
    console.log('OK: cordis.patch.yml（presets:auto 区）')
  }
} else {
  fs.writeFileSync(bundleFile, bundleNext)
  console.log('written: cordis.patch.yml（presets:auto 区）')
}
// —— 预设引用校验（v0.16.12）：解析不了 = 该预设会整个激活失败、工具静默消失 ——
{
  const problems = validatePluginRefs()
  if (problems.length) {
    console.error('')
    console.error('⛔ 预设里有 ' + problems.length + ' 个引用无法解析（装不上时该预设会整个激活失败，工具会静默消失）：')
    for (const p of problems) console.error('   ' + p.src + '  ' + p.id + ' → ' + p.name + '  [' + p.code + ']')
    console.error('   处理：确认包已安装 / 子路径确实在该包 exports 中导出 / 或从预设移除该行。')
    process.exit(1)
  }
  console.log('OK: 预设引用全部可解析（' + bases_hint() + '）')
}
process.exit(failed ? 1 : 0)
function bases_hint() {
  return '已校验 profile: ' + (selectedProfiles.length ? selectedProfiles.join('/') : '(repo)')
}
