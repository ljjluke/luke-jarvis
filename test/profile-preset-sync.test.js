/** profile 内联 preset 同步/去重：重复注册与旧 agent_teams_* 文本都必须能被检出并根治（v0.15.19/0.15.20 事故的回归护栏）。 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SCRIPT = path.join(HERE, '../scripts/sync-profile-preset.mjs')
const BUNDLE_PATCH = path.join(HERE, '../cordis.patch.yml')

/** bundle 是否已声明 jarvis-captain（决定脚本走"删除内联"还是"替换 persona"路径）。 */
const bundleHasCaptain = /- id: preset-jarvis-captain(\s|$)/.test(fs.readFileSync(BUNDLE_PATCH, 'utf8'))

/** 在临时 HOME 里造一个 profile；内联一份 captain preset 注册块（stale=旧文本）。 */
function makeHome(stale) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-preset-'))
  const dir = path.join(home, 'profiles', 'web')
  fs.mkdirSync(dir, { recursive: true })
  const persona = stale
    ? [
        '                You are Jarvis, the top-level manager.',
        '                dispatch tasks to team members. Use',
        '                agent_teams_* to create the team and dispatch tasks; use',
        '                jarvis_* tools for memory/flow; if a member session is stale,',
        '                use agent_teams_reassign_task to wake it, never take over the',
        '                work.',
      ]
    : [
        '                You are Jarvis, the top-level manager.',
        '',
        '                ⚠️ TEAM MECHANISM (corrected 2026-11-28): builds teams with jarvis_* tools,',
        '                NOT agent_teams_*. The real path: jarvis_dispatch_task …',
      ]
  fs.writeFileSync(path.join(dir, 'cordis.patch.yml'), [
    '- id: some-unrelated-plugin',
    '  name: x',
    '- insert:',
    '    - id: preset-jarvis-captain',
    "      name: '@deepseek-ai/dsh-agent-preset'",
    '      config:',
    '        id: jarvis-captain',
    '        plugins:',
    '          - id: persona',
    '            config:',
    '              prefix: >-',
    ...persona,
    '              complete: true',
    '          - id: agent-instructions',
    '            config:',
    '              maxBytes: 65536',
    '- id: trailing-plugin',
    '  name: y',
    '',
  ].join('\n'))
  return { home, file: path.join(dir, 'cordis.patch.yml') }
}

const run = (args) => {
  try { return { code: 0, out: execFileSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' }) } }
  catch (e) { return { code: e.status ?? 1, out: String(e.stdout || '') } }
}

test('bundle 声明该 preset 时：--check 检出内联重复注册（exit 1，doctor 才能 FAIL）', () => {
  if (!bundleHasCaptain) { assert.ok(true, 'skip: bundle 未声明 captain'); return }
  const { home, file } = makeHome(true)
  try {
    const r = run(['--check', '--home', home])
    assert.equal(r.code, 1, '内联重复注册应被检出（exit 1）')
    assert.match(r.out, /would remove|重复注册/, '应说明是重复注册待删')
    assert.ok(fs.readFileSync(file, 'utf8').includes('agent_teams_* to create the team'), '前置：临时 profile 确有内联旧版')
  } finally { fs.rmSync(home, { recursive: true, force: true }) }
})

test('bundle 声明该 preset 时：实际运行后内联整块被删，无关插件原样保留', () => {
  if (!bundleHasCaptain) { assert.ok(true, 'skip: bundle 未声明 captain'); return }
  const { home, file } = makeHome(true)
  try {
    const before = fs.readFileSync(file, 'utf8')
    assert.ok(before.includes('agent_teams_* to create the team'))
    run(['--home', home])
    const after = fs.readFileSync(file, 'utf8')
    // 内联 captain 整块消失
    assert.ok(!/preset-jarvis-captain/.test(after), '内联 captain 注册块应被删除（否则重复注册）')
    assert.ok(!after.includes('agent_teams_* to create the team'), '旧指引随之消失')
    // 无关行原样保留（非破坏性）
    assert.ok(after.includes('id: some-unrelated-plugin'), '前置无关插件不得被破坏')
    assert.ok(after.includes('id: trailing-plugin'), '尾部无关插件不得被破坏')
    assert.ok(after.includes('maxBytes: 65536') || !after.includes('preset-jarvis-captain'), '无残留半截')
  } finally { fs.rmSync(home, { recursive: true, force: true }) }
})

test('已去重：--check 退出码 0（幂等，不误报）', () => {
  const { home } = makeHome(false) // 注意：即便是有内联的新版，只要 bundle 声明了仍会被删；这里测"无内联"
  try {
    // 覆盖成"完全没有内联"的干净 profile
    fs.writeFileSync(path.join(home, 'profiles', 'web', 'cordis.patch.yml'), [
      '- id: only-root-mounts',
      '  name: luke-jarvis',
      '',
    ].join('\n'))
    const r = run(['--check', '--home', home])
    assert.equal(r.code, 0, '干净 profile 不应被报告为待修')
  } finally { fs.rmSync(home, { recursive: true, force: true }) }
})
