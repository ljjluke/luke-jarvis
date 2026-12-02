/** 根治：jarvis 工作区未建队时，禁止直接开子任务（原生 subagent 绕过任务单）。 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { captainExecutionGuard, _captainIds, ANY_TOPLEVEL } from '../src/host/gates/stage.js'

function mkWs({ teams = null, escape = false, jarvis = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stlk-'))
  if (jarvis) fs.mkdirSync(path.join(dir, '.jarvis'), { recursive: true })
  if (teams) {
    fs.mkdirSync(path.join(dir, '.agent-teams'), { recursive: true })
    for (const t of teams) {
      fs.mkdirSync(path.join(dir, '.agent-teams', t.name), { recursive: true })
      fs.writeFileSync(path.join(dir, '.agent-teams', t.name, 'team.json'), JSON.stringify({ captainSessionId: t.cap, tasks: [] }))
    }
  }
  if (escape) {
    // v0.16.6：逃生阀必须人工授权（声明 + 早于进程启动），空文件不再放行。
    const f = path.join(dir, '.jarvis/allow-captain-exec')
    fs.writeFileSync(f, 'authorized-by: test-operator\nreason: 单元测试模拟人工授权')
    const old = Date.now() - 10 * 60 * 1000
    fs.utimesSync(f, new Date(old), new Date(old))
  }
  return dir
}
function rm(d) { fs.rmSync(d, { recursive: true, force: true }) }
function mkExec(name, cwd, sid) { return { name, agent: { session: { id: sid, header: { cwd } } } } }

test('根治：未建队时 subagent 被拦（这是绕过任务单的主要入口）', () => {
  const ws = mkWs()
  try {
    assert.ok(_captainIds(ws).has(ANY_TOPLEVEL), '未建队应标记 ANY_TOPLEVEL')
    const r = captainExecutionGuard(mkExec('subagent', ws, 'sess-any'))
    assert.ok(typeof r === 'string' && r.length > 0, '未建队时 subagent 必须被拦')
    assert.match(r, /还没建队|建队/, '提示应指向「先建队」')
    assert.match(r, /派活|dispatch_task/, '应给正确路径')
    // v0.31：不再是"全部拦死 + 给逃生阀"，而是"只拦开子 agent + 明确说 bash/读写不拦"
    assert.match(r, /bash \/ 读写工具在未建队时不拦/, '必须说明 bash/读写不拦（否则用户以为又被锁死了）')
    // v0.32：文案必须带上"现在在哪 / 还差什么 / 下一步敲什么"，否则模型会反复重试
    assert.match(r, /你现在在哪/, '必须告知当前阶段')
    assert.match(r, /按顺序做/, '必须给出可照抄的下一步清单')
  } finally { rm(ws) }
})

test('根治：未建队时 bash/edit/write **不拦**（v0.31 反转，用户实测"无法正常工作"的死锁）', () => {
  const ws = mkWs()
  try {
    // 原实现：未建队时把 bash/edit/write 一起拦死 → 连 python3 解压附件都做不了 →
    // 产出不了需求规格 → 永远过不了 clarify 闸 → 永远建不了队 → 死锁。
    // 修正：没团队时没有"成员被架空"问题，用户就是唯一干活的人，不该拦。
    for (const n of ['bash', 'edit', 'write']) {
      assert.equal(captainExecutionGuard(mkExec(n, ws, 'sx')), undefined, `${n} 在未建队时应放行（否则死锁）`)
    }
    // 但绕过任务单的入口仍必须拦
    for (const n of ['subagent', 'workflow', 'ralph']) {
      assert.ok(typeof captainExecutionGuard(mkExec(n, ws, 'sx')) === 'string', `${n} 在未建队时应被拦`)
    }
  } finally { rm(ws) }
})

test('根治：jarvis_* 工具仍然全部放行（建队通道不能被堵）', () => {
  const ws = mkWs()
  try {
    for (const n of ['jarvis_flowguard', 'jarvis_distill', 'jarvis_company', 'jarvis_dispatch_task', 'jarvis_ticket', 'jarvis_gc', 'jarvis_mind']) {
      assert.equal(captainExecutionGuard(mkExec(n, ws, 'sx')), undefined, `${n} 必须放行`)
    }
  } finally { rm(ws) }
})

test('根治：逃生阀 allow-captain-exec 只有人工授权才生效（空文件/模型自建不算）', () => {
  // 空文件（模型照提示自己 touch 的那种）→ 不放行
  const blank = mkWs()
  try {
    fs.writeFileSync(path.join(blank, '.jarvis/allow-captain-exec'), '')
    assert.ok(_captainIds(blank).has(ANY_TOPLEVEL), '空逃生阀不得放行（模型会自建绕过协议）')
    assert.ok(typeof captainExecutionGuard(mkExec('subagent', blank, 'sx')) === 'string', '空逃生阀下 subagent 仍被拦')
  } finally { rm(blank) }
  // 人工授权（声明 + 早于启动）→ 放行
  const ws = mkWs({ escape: true })
  try {
    assert.equal(_captainIds(ws).size, 0, '人工授权的逃生阀不标记任何 captain')
    assert.equal(captainExecutionGuard(mkExec('subagent', ws, 'sx')), undefined, '人工授权下应放行')
  } finally { rm(ws) }
})

test('根治：非 jarvis 工作区完全不受影响（不误伤正常项目）', () => {
  const ws = mkWs({ jarvis: false })
  try {
    assert.equal(captainExecutionGuard(mkExec('subagent', ws, 'sx')), undefined, '没有 .jarvis 的项目不管')
  } finally { rm(ws) }
})

test('根治：已建队时回归精确判定（只拦 captain，不误伤成员）', () => {
  const ws = mkWs({ teams: [{ name: 'team-a', cap: 'sess-cap' }] })
  try {
    const caps = _captainIds(ws)
    assert.ok(caps.has('sess-cap'), '能认出真实 captain')
    assert.ok(!caps.has(ANY_TOPLEVEL), '建队后不该再走兜底')
    assert.ok(typeof captainExecutionGuard(mkExec('bash', ws, 'sess-cap')) === 'string', 'captain 被拦')
    assert.equal(captainExecutionGuard(mkExec('bash', ws, 'sess-member')), undefined, '成员放行')
  } finally { rm(ws) }
})

test('根治：拒绝文案不得误导为死锁（必须给出可执行的三步）', () => {
  const ws = mkWs()
  try {
    const r = captainExecutionGuard(mkExec('subagent', ws, 'sx'))
    assert.ok(r.includes('①') && r.includes('②') && r.includes('③'), '要有分步指引')
    assert.ok(!/gc 收走/.test(r), '不该建议用 gc 解锁（那是臆测）')
  } finally { rm(ws) }
})
