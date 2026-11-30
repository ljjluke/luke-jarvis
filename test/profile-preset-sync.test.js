/** profile 内联 preset 同步：旧 agent_teams_* 指引必须能被检出并自动修正（v0.15.19 事故的回归护栏）。 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../scripts/sync-profile-preset.mjs')

/** 生成一个最小 profile：一个旧版 captain persona 的内联 preset。 */
function makeFakeHome(stale) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-preset-'))
  const dir = path.join(home, 'profiles', 'web')
  fs.mkdirSync(dir, { recursive: true })
  const persona = stale
    ? [
        '                You are Jarvis, the top-level manager of a digital-employee',
        '                company. You ONLY receive requirements, decide the domain,',
        '                dispatch tasks to team members, supervise, adjudicate, and',
        '                report results. Use',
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
    '- insert:',
    '    - id: preset-jarvis-captain',
    "      name: '@deepseek-ai/dsh-agent-preset'",
    '      config:',
    '        plugins:',
    '          - id: persona',
    '            config:',
    '              prefix: >-',
    ...persona,
    '              complete: true',
    '          - id: agent-instructions',
    '            config:',
    '              maxBytes: 65536',
    '',
  ].join('\n'))
  return { home, file: path.join(dir, 'cordis.patch.yml') }
}

const run = (args) => {
  try { return { code: 0, out: execFileSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' }) } }
  catch (e) { return { code: e.status ?? 1, out: String(e.stdout || '') } }
}

test('旧 agent_teams_* 指引：--check 必须退出码 1（doctor 才能 FAIL 告警）', () => {
  const { home } = makeFakeHome(true)
  try {
    const r = run(['--check', '--home', home])
    assert.equal(r.code, 1, '旧指引应被检出（exit 1）')
    assert.match(r.out, /would fix|old/, '应说明待修')
  } finally { fs.rmSync(home, { recursive: true, force: true }) }
})

test('旧 agent_teams_* 指引：实际运行后必须消失，且替换成含 jarvis 链路的修正版', () => {
  const { home, file } = makeFakeHome(true)
  try {
    const before = fs.readFileSync(file, 'utf8')
    assert.ok(before.includes('agent_teams_* to create the team'), '前置：造出的确实是旧版')
    run(['--home', home])
    const after = fs.readFileSync(file, 'utf8')
    assert.ok(!after.includes('agent_teams_* to create the team'), '修完不得再有旧指引')
    assert.ok(!after.includes('agent_teams_reassign_task to wake'), '修完不得再有旧指引（变体）')
    assert.match(after, /TEAM MECHANISM|jarvis_dispatch_task/, '应替换成 bundle 的修正版（含 jarvis 链路）')
    // 其它行必须原样保留（非破坏性）
    assert.ok(after.includes('maxBytes: 65536'), '非 persona 的配置行不得被破坏')
  } finally { fs.rmSync(home, { recursive: true, force: true }) }
})

test('已是修正版：--check 退出码 0（幂等，不误报）', () => {
  const { home } = makeFakeHome(false)
  try {
    const r = run(['--check', '--home', home])
    assert.equal(r.code, 0, '修正版不应被报告为待修')
  } finally { fs.rmSync(home, { recursive: true, force: true }) }
})
