/** 自建子任务执行器：把 core 的 Executor 端口接到 DSH 原生 subagents 运行时。
 *
 *  背景（docs/CORE.md 迁移台账 P3-a）：任务单内核（host/core 的 Ticket 状态机）开单时
 *  会调用 executor.start(ticket, assignment)，此前接的是 noopExecutor——单开了没人干。
 *  本模块实现真执行：创建成员子会话执行任务，成员用 jarvis_ticket(report) 回报推进状态机，
 *  从而替代 @nanmicoder/dsh-agent-teams 的派单运行时。
 *
 *  DSH 原生 API（0.1.5-rc 宿主实测形态，与 agent-teams harness-compat 同源）：
 *    · ctx.subagents.getProvider(name)/list()          provider 注册表（如 subagent-spawn）
 *    · ctx.subagents.startActivation/startContinuable/start(start)   创建成员子会话
 *    · ctx.subagents.followup(parent, childId, text)   向成员投递 prompt（唤醒/排队）
 *    · ctx.agents.get(sessionId)                       Agent（status/cancel/whenIdle）
 *  简化决策（第一版）：
 *    · persona/toolFilter 不走宿主注册（兼容分支多），角色宪法全部内联在任务简报文本里；
 *    · 成员防越权（不能开单/裁决/换人）由本模块 guard：isChild() 拦 jarvis_ticket captain 专属动作；
 *    · childId 映射持久化 <project>/.jarvis/tickets/exec-map.json；派单审计走 events.jsonl；
 *    · 成员空闲未汇报 → followup 提醒（每单最多 3 次）。
 */
import { createRequire } from 'node:module'
import { appendEvent } from '../state/events.js'
import { getRuntimeContext, getLatestExec, getFsService } from '../runtime.js'
import { readCompanyState } from '../state/company-io.js'
import { MEMBER_DELIBERATION, STAGE_DELIBERATION, STUCK_MEETING, ponderTierOf, tierGuidance, tierRequiresPonder } from '../protocol/deliberation.js'
import { pickMemberPreset } from '../presets-role.js'

const _require = createRequire(import.meta.url)
function nodeFs() { return _require('node:fs') }
function nodePath() { return _require('node:path') }

/** STATUS.md 相对路径（工作区内的固定锚点）。模块级：deliver.js 汇报校验也要用。 */
export function statusRelPath(ticket, assignment) {
  const tid = (ticket && ticket.id) || (assignment && assignment.id) || 'unknown'
  return `.jarvis/outputs/${tid}/STATUS.md`
}

/** 交接时校验 STATUS.md 是否新鲜（成员自己有没有维护）。
 *  返回提示文本；空 = 正常。⛔ 不阻塞汇报，只做「如实告知」。
 */
export function checkStatusFreshness(projectDir, ticket, assignment, maxAgeMin = 30) {
  try {
    const fsM = nodeFs()
    const pathM = nodePath()
    const abs = pathM.join(String(projectDir || ''), statusRelPath(ticket, assignment))
    let text = ''
    try { text = fsM.readFileSync(abs, 'utf8') } catch { text = '' }
    if (!text) {
      return '⚠️ 这个任务单没有 STATUS.md——上下文压缩后你将无法恢复进度。请在收尾前补写 ' +
        `${statusRelPath(ticket, assignment)}（现在做到哪 / 下一步 / 卡在哪）。`
    }
    const st = fsM.statSync(abs)
    const ageMin = Math.round((Date.now() - st.mtimeMs) / 60000)
    // 只有插件自动段 = 成员没自己维护过（自动段以 STATUS_MARK 开头）
    const afterMark = text.split('<!-- jarvis:auto-status -->')[1] || ''
    const ownLines = afterMark.split('\n').map((l) => l.trim())
      .filter((l) => l && !l.startsWith('<!--') && !l.startsWith('- ') && !l.startsWith('# '))
    if (!ownLines.length) {
      return '⚠️ STATUS.md 目前只有插件自动段，没有你自己的进度记录——请补上「现在做到哪 / 下一步 / 卡在哪」。'
    }
    if (ageMin > maxAgeMin) {
      return `⚠️ STATUS.md 已有 ${ageMin} 分钟没更新（超过 ${maxAgeMin} 分钟）——如果真的完成/卡住了，请更新它再汇报。`
    }
    return ''
  } catch { return '' }
}

const QUEUE_PROMPT = Symbol.for('dsh.subagent.queuePrompt')
const DELIVER_PROMPT = Symbol.for('dsh.subagent.deliverPrompt')

const CHILDREN_BY_ROOT = new Map() // projectDir -> Set<childId>（进程内，防递归守卫用）
const REMIND_LIMIT = 3
const REMIND_INTERVAL_MS = 60_000

function loadExecMap(root) {
  const fs = nodeFs(); const path = nodePath()
  if (!fs || !path || !root) return {}
  try { return JSON.parse(fs.readFileSync(path.join(root, '.jarvis', 'tickets', 'exec-map.json'), 'utf8')) || {} } catch { return {} }
}
function saveExecMap(root, map) {
  const fs = nodeFs(); const path = nodePath()
  if (!fs || !path || !root) return
  try {
    const file = path.join(root, '.jarvis', 'tickets', 'exec-map.json')
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const tmp = `${file}.tmp-${process.pid}-${Date.now()}`
    fs.writeFileSync(tmp, JSON.stringify(map, null, 2))
    fs.renameSync(tmp, file)
  } catch { /* 持久化失败不阻断派单 */ }
}

function captainAgent() {
  const exec = getLatestExec()
  if (exec && exec.agent && exec.agent.id) return exec.agent
  if (exec && exec.session && exec.session.id) return { id: exec.session.id, session: exec.session }
  return null
}

function pickProvider(runtime) {
  try {
    if (typeof runtime.getProvider === 'function' && runtime.getProvider('subagent-spawn')) return 'subagent-spawn'
  } catch { /* 继续探测 */ }
  try {
    const names = typeof runtime.list === 'function' ? runtime.list() : []
    return Array.isArray(names) && names.length ? String(names[0]) : null
  } catch { return null }
}

function memberBrief(ticket, assignment, employee, projectDir) {
  const mandate = ticket.mandate || {}
  const name = employee && employee.name ? String(employee.name) : `成员（${assignment.role}）`
  // ponder 分档（v0.16）：档位在派活时由任务单定死，成员只能按给定档执行。
  // 旧版固定注入轻量四步、完全不提 ponder → 全公司事实上没人在跑十阶段
  // （因为执行器根本没接过「高赌注要跑 ponder」这条路）。现在按档注入。
  const tier = ponderTierOf(ticket)
  const lines = [
    `你是数字公司的成员「${name}」，承接角色：${assignment.role}。`,
    ``,
    `任务单 ${ticket.id}（${ticket.stage} 阶段）：${ticket.title}`,
    mandate.basis ? `授权依据：${mandate.basis}` : '',
    `工作区：${projectDir}`,
    ``,
    `工作要求：`,
    `0. ${tierGuidance(tier).split('\n')[0]}`,
    ...tierGuidance(tier).split('\n').slice(1).map((l) => `   ${l}`),
    `1. ${MEMBER_DELIBERATION.split('\n')[0]}`,
    ...MEMBER_DELIBERATION.split('\n').slice(1).map((l) => `   ${l}`),
    `2. ${STAGE_DELIBERATION.split('\n')[0]}`,
    ...STAGE_DELIBERATION.split('\n').slice(1).map((l) => `   ${l}`),
    `3. ${STUCK_MEETING.split('\n')[0]}`,
    ...STUCK_MEETING.split('\n').slice(1).map((l) => `   ${l}`),
    ...(ticket.meta && ticket.meta.brief
      ? [`4. 角色卡与协同须知（蒸馏卡全文，必须遵守）：`, ...String(ticket.meta.brief).split('\n').map((l) => `   ${l}`)]
      : []),
    `5. 独立完成本任务单；产出文件写进工作区（建议 .jarvis/outputs/ 下按 ticketId 建目录），关键结论写清楚。`,
    `5b. 【进度自保 · 重要】随时把当前进度写进 .jarvis/outputs/${ticket.id}/STATUS.md（一行「现在做到哪 / 下一步 / 卡在哪」即可）。`,
    `    为什么：你的对话上下文可能被压缩，压缩后那份 brief 会消失；STATUS.md 是你唯一的恢复锚点——`,
    `    中断后先读它，就知道自己做到哪了。这也让主会话能随时查看你的真实进度。`,
    `6. 完成或阶段性进展必须汇报——调用工具 jarvis_ticket：`,
    `   action=report, ticketId=${ticket.id}, assignmentId=${assignment.id},`,
    `   state=ready（已交付）/ progress（进行中，说明做到哪）/ blocked（缺依赖或等确认）/ failed（失败及原因），`,
    `   summary=一句话结果与产出位置。ready/blocked/failed 后本单交回 captain。`,
    `7. 禁止调用 jarvis_ticket 的 open/adjudicate/retry/stop/dismiss（那是 captain 专属）。可以用你环境里的原生子代理（subagent）自主开子任务干细分工作——Super-agent 式自主：深度最多 1 层（子任务的子任务不得再开）；子任务不另开任务单，产出与结论必须并进你对本单的汇报。`,
    `8. 汇报后、收尾前，做一次「空闲找活」（自主性，用户定调）：花一分钟看工作区——黑板未决项、.jarvis/docs/教训、需求规格/待办里有没有明确的下一个活？有就用 jarvis_ticket 提案：action=propose, title=一句话, why=业务理由（出处）, deliberation=推演摘要（方案对比+择优理由）, basis=依据出处。提案≠开工，captain 裁决后才开单；没找到明确的活就直接收尾，不许为提案而提案。`,
    `9. 若收到「提醒」prompt，按提醒要求立即汇报。`,
  ].filter((l) => l !== '')
  return lines.join('\n')
}

async function readEmployee(projectDir, role) {
  try {
    const fsSvc = getFsService()
    const state = await readCompanyState(fsSvc, projectDir)
    return (state && Array.isArray(state.employees) ? state.employees : []).find((e) => e && e.role === role) || null
  } catch { return null }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function createDshExecutor({ projectDir, getEngine, labelPrefix = 'jarvis-ticket' }) {
  const root = String(projectDir || '')
  if (!CHILDREN_BY_ROOT.has(root)) CHILDREN_BY_ROOT.set(root, new Set())
  const children = CHILDREN_BY_ROOT.get(root)
  const execMap = loadExecMap(root)

  function record(ticketId, assignmentId, patch) {
    const slot = (execMap[ticketId] = execMap[ticketId] || {})
    slot[assignmentId] = { ...(slot[assignmentId] || {}), ...patch }
    saveExecMap(root, execMap)
    // v0.16.7：把 childId / 预设同步进任务单本身——否则「任务管理」里看不到员工会话，
    //   也就无法核查该会话到底用了哪些插件工具（用户实测需求）。
    try {
      const fsMod = nodeFs()
      const pathMod = nodePath()
      if (fsMod && pathMod) {
        const tf = pathMod.join(root, '.jarvis', 'tickets', `${String(ticketId)}.json`)
        if (fsMod.existsSync(tf)) {
          const t = JSON.parse(fsMod.readFileSync(tf, 'utf8'))
          const asg = (t.assignments || []).find((a) => String(a.id) === String(assignmentId))
          if (asg) {
            if (patch && patch.childId) asg.childId = String(patch.childId)
            if (patch && patch.provider) asg.provider = String(patch.provider)
            if (patch && patch.resumedPreset) asg.preset = String(patch.resumedPreset)
            if (patch && patch.reused) asg.reused = true
            t.updatedAt = new Date().toISOString()
            const tmp = tf + '.tmp-' + process.pid
            fsMod.writeFileSync(tmp, JSON.stringify(t, null, 2))
            fsMod.renameSync(tmp, tf)
          }
        }
      }
    } catch { /* 回写失败不影响派活 */ }
  }

  /* ── 按角色复用子会话 ────────────────────────────────────────────────
     问题（用户实测）：每派一单就新开一个子会话，子会话数随任务线性叠加；
     同一角色（如「前端」）做了 10 单就开了 10 个子会话，且新会话没有角色记忆。
     正确做法：一个角色在整个项目里只开一个子会话，后续任务用 followup 投递进去。

     实现：exec-map.json 里已有 childId 记录（跨进程存活），按 role 反查。
     复用条件（全部满足才复用）：
       ① 该角色确有 childId；
       ② 该子会话仍活着（agent 存在且非已终结）；
       ③ 它当前不在「正在执行另一单」的状态（避免两单交错写入）。
     否则新建——宁可多开一个，也不能把任务投进一个可能已死的会话。 */
  function findReusableChild(runtime, role) {
    const wanted = String(role || '').trim()
    if (!wanted) return null
    let ctx = null
    try { ctx = getRuntimeContext() } catch { return null }
    const agents = (() => { try { return ctx && ctx.agents && ctx.agents.list ? ctx.agents.list() : [] } catch { return [] } })()
    const liveIds = new Map()
    for (const a of Array.isArray(agents) ? agents : []) {
      try {
        const sid = String((a && a.session && a.session.id) || '')
        if (sid) liveIds.set(sid, a)
      } catch { /* 单个坏条目跳过 */ }
    }
    // 反查：这个角色最近一次派发用的 childId（retired 的跳过——已换人）
    let best = null
    for (const [, slot] of Object.entries(execMap)) {
      for (const [, info] of Object.entries(slot || {})) {
        if (String(info && info.role || '') !== wanted) continue
        if (info && info.retired) continue
        const childId = String(info && info.childId || '')
        if (!childId) continue
        const at = String(info.startedAt || '')
        if (!best || at > best.at) best = { childId, at }
      }
    }
    if (!best) return null
    const agent = liveIds.get(best.childId)
    if (!agent) return null                       // 会话已不存在：不复用
    let status = ''
    try { status = String(agent.status || '') } catch { status = '' }
    if (status === 'ended' || status === 'closed' || status === 'terminated') return null
    // ⚠️ 角色正忙时**不再拒绝复用**——原实现这里无条件 return null，
    // 结果是「同一个角色在跑 A，派 B 给它就新开一个会话」，子会话数随任务线性增长。
    // 用户定调（2026-11-18）：只有「CEO 开除员工 → 猎头重新招募」才允许创建新的成员会话。
    // 正忙时的正确做法是**排队投递**（deliverPrompt 的 'queue' 档），让它干完 A 再办 B，
    // 而不是另开一个人。所以这里不再按 running 状态拦截，交由投递通道排队。
    console.debug(`[luke-jarvis] 复用角色「${wanted}」的子会话 ${best.childId}${status ? `（当前 ${status}，新任务排队）` : ''}`)
    return best.childId
  }

  /**
   * 新建成员会话前的**唯一合法凭据检查**。
   *
   * 用户定调（2026-11-18）：不要无限创建子任务。新建只允许一种情况——
   * 该角色已被 CEO 开除（exec-map 里有 retired 记录 / company-state 里 status=terminated），
   * 且走的是「猎头重新招募」这条路径。除此之外，新任务一律排队进原会话。
   *
   * @returns {{allowed:boolean, reason:string, retiredRecord?:object}}
   */
  function canCreateNewChild(role) {
    const wanted = String(role || '').trim()
    if (!wanted) return { allowed: false, reason: '角色名为空，无法判断是否可新建' }
    // ① 查 exec-map：这个角色是否被标过 retired（换人）
    let retired = null
    for (const [, slot] of Object.entries(execMap)) {
      for (const [, info] of Object.entries(slot || {})) {
        if (String(info && info.role || '') !== wanted) continue
        if (info && info.retired) {
          const at = String(info.retiredAt || info.startedAt || '')
          if (!retired || at > String(retired.retiredAt || '')) retired = { ...info, retiredAt: at }
        }
      }
    }
    if (retired) return { allowed: true, reason: `角色「${wanted}」已被换下（${retired.retireReason || '未写原因'}）`, retiredRecord: retired }
    // ② 再查 company-state：员工是否 terminated（开除）
    try {
      const pathM = nodePath()
      const fsM = nodeFs()
      if (!pathM || !fsM) return { allowed: false, reason: '拿不到 fs/path，无法核对开除记录' }
      const st = JSON.parse(fsM.readFileSync(pathM.join(root, '.jarvis', 'company-state.json'), 'utf8'))
      const emp = (st && Array.isArray(st.employees) ? st.employees : []).find((e) => String((e && (e.role || e.name)) || '') === wanted)
      if (emp && String(emp.status || '') === 'terminated') {
        return { allowed: true, reason: `员工「${wanted}」已离任（${emp.leaveReason || emp.note || '未写原因'}）` }
      }
    } catch { /* 没有 company-state 就只看 exec-map */ }
    return { allowed: false, reason: `角色「${wanted}」没有开除记录——按规则应复用原会话排队，而不是新开` }
  }

  async function deliverPrompt(runtime, parent, childId, content) {
    if (typeof runtime.followup === 'function' && parent) {
      return runtime.followup.call(runtime, parent, childId, content, {})
    }
    const deliver = runtime[DELIVER_PROMPT]
    if (typeof deliver === 'function' && parent) {
      return deliver.call(runtime, parent, childId, content, undefined, undefined, 'queue')
    }
    const queue = runtime[QUEUE_PROMPT]
    if (typeof queue === 'function' && parent) {
      return queue.call(runtime, parent, childId, content, undefined, undefined)
    }
    throw new Error('无可用 prompt 投递通道')
  }

  /**
   * 中途干预：把一句话**插进正在跑的成员会话**，而不排队等它做完。
   *
   * 语义差别（宿主原来就有两档，这里各用其位）：
   *   · followup/queue —— 排到队尾，等当前这轮跑完再处理（派新活用这个）
   *   · steer        —— 打断当前这轮，立刻改变它的方向（老板说「等等，别打那个」用这个）
   *
   * 这正是贾维斯与"任务队列"的分水岭：托尼能随时开口改主意，
   * 而不是只能等助手把活干完再提意见。
   *
   * 投递前校验：必须是本执行器派出的子会话（children 集合），防止误投到别人的会话。
   */
  async function steerPrompt(runtime, parent, childId, content) {
    if (!childId) throw new Error('缺少目标会话')
    if (!children.has(String(childId))) throw new Error('只能对这次派出去的成员说话')
    const deliver = runtime[DELIVER_PROMPT]
    if (typeof deliver === 'function' && parent) {
      // 第 7 参数是 delivery 档位：'steer' 走 agent.steer()，立即生效
      return deliver.call(runtime, parent, childId, content, undefined, undefined, 'steer')
    }
    // 宿主没有 deliverPrompt 符号时，退化为 followup（排队语义，聊胜于无，但要如实标注）
    if (typeof runtime.followup === 'function' && parent) {
      return runtime.followup.call(runtime, parent, childId, content, {})
    }
    throw new Error('宿主不支持中途干预（无 deliverPrompt/steer 通道）')
  }

  /** 成员会话续接线索：上下文压缩后成员会忘掉 brief，提醒时重新给最小可抓线索。
   *  （长会话保活第 ④ 层：成员是独立会话，压缩同样致命，而它没有主会话那套续接注入） */
  function memberResumeHint(ticket, assignment, projectDir) {
    const statusPath = statusRelPath(ticket, assignment)
    const tier = ponderTierOf(ticket)
    const needsPonder = tierRequiresPonder(tier)
    return [
      '【续接线索 · 上下文若已被压缩，以下是你该记住的最小事实】',
      `- 任务单：${ticket && ticket.id || '?'}（${ticket && ticket.stage || '?'} 阶段）：${ticket && ticket.title || '?'}`,
      `- 你的角色：${assignment && assignment.role || '?'}；assignmentId=${assignment && assignment.id || '?'}`,
      `- 工作区：${projectDir}`,
      `- 思考档位：${tier}${needsPonder ? '（必须真跑 ponder 十阶段，收口时逐单核验）' : '（免跑 ponder，自检三条即可）'}`,
      `- 外部查证：结论要有外部来源，不能拿模型记忆当查证；查不了就在回报里标「受限环境推演」`,
      ...(needsPonder ? [
        `- 若本单已开始跑 ponder：runId 与 dataDir 应记在 ${statusPath} 里`,
        `  （压缩后忘了就查 STATUS.md；核验时 captain 要 runId + dataDir + taskId 三样）`,
        `- ponder 已为 DSH 插件：用 ponder_start / ponder_step / ponder_verify 推进（自动 per-run 隔离）`,
        `- 成员会话有 subagent 权限（本环境 maxDepth=2）：发散阶段优先用原生 subagent 真并行（bagua≥8/plans≥5/score≥3/simulate≥3/debate≥3），ponder_step 的 agents 报真实起并全部返回的数——伪报=核验 FAIL`,
      ] : []),
      `- 你的进度应写在：${statusPath}（若中断过，先读这个文件恢复上下文）`,
      `- 交付物目录：.jarvis/outputs/${ticket && ticket.id || '?'}/`,
    ].join('\n')
  }

  /** 插件自动写 STATUS.md —— 不依赖模型自觉。
   *  为什么需要这一层：brief 里只是"要求"成员自己写，而压缩后它可能连这个要求都忘了。
   *  插件用 ticket 的真实状态（谁、哪单、什么阶段、什么状态）落盘一份，
   *  即使成员完全失忆，STATUS.md 里也有可恢复的事实骨架。
   *  成员自己写的详细内容不会被覆盖（只在文件不存在或插件标记段缺失时补写）。
   */
  const STATUS_MARK = '<!-- jarvis:auto-status -->'
  function autoWriteStatus(projectDir, ticket, assignment) {
    try {
      const fsM = _require('node:fs')
      const pathM = _require('node:path')
      const rel = statusRelPath(ticket, assignment)
      const abs = pathM.join(String(projectDir || ''), rel)
      const stage = String((ticket && ticket.stage) || '?')
      const title = String((ticket && ticket.title) || '')
      const role = String((assignment && assignment.role) || '')
      const aid = String((assignment && assignment.id) || '')
      // 档位写进自动段：成员失忆后，从 STATUS.md 就能看出这单要不要跑 ponder，
      // 以及 ponder 的锚点该记在哪里（否则压缩后连"我该跑 ponder"都忘了）。
      const tier = ponderTierOf(ticket)
      const block = [
        STATUS_MARK,
        `# 任务进度（插件自动维护，请不要删除本段）`,
        `- 任务单：${(ticket && ticket.id) || '?'}（${stage} 阶段）：${title}`,
        `- 我的角色：${role}；assignmentId=${aid}`,
        `- 思考档位：${tier}${tierRequiresPonder(tier) ? '（必须跑 ponder 十阶段；run_id/PONDER_DATA_DIR 请记在本段下方）' : '（免跑 ponder，自检三条即可）'}`,
        `- 外部查证：结论要有外部来源；查不了标「受限环境推演」，不许拿记忆冒充查证`,
        `- 更新时间：${new Date().toISOString()}`,
        `- 交付物目录：.jarvis/outputs/${(ticket && ticket.id) || '?'}/`,
        '',
        '<!-- 以下由你（成员）自己维护：现在做到哪 / 下一步 / 卡在哪 / ponder run_id -->',
      ].join('\n')
      let existing = ''
      try { existing = fsM.readFileSync(abs, 'utf8') } catch { existing = '' }
      if (!existing) {
        fsM.mkdirSync(pathM.dirname(abs), { recursive: true })
        fsM.writeFileSync(abs, block + '\n')
        return { written: true, created: true }
      }
      // 已有文件：只在缺少插件标记段时补在最前（不覆盖成员写的内容）
      if (!existing.includes(STATUS_MARK)) {
        fsM.writeFileSync(abs, block + '\n\n' + existing)
        return { written: true, created: false }
      }
      return { written: false, created: false }
    } catch { return { written: false, created: false } }
  }

  /** 成员空闲未汇报 → 提醒（限次）；票结束即停。 */
  function watchChild(ticketId, assignmentId, childId, parent) {
    void (async () => {
      for (let i = 0; i < REMIND_LIMIT; i++) {
        await sleep(REMIND_INTERVAL_MS)
        try {
          const ctx = getRuntimeContext()
          const runtime = ctx && ctx.subagents
          if (!runtime) return
          const engine = getEngine && getEngine()
          const view = engine && typeof engine.view === 'function' ? engine.view(ticketId) : null
          if (!view || view.ticket.ended) return
          const asg = (view.ticket.assignments || []).find((a) => a.id === assignmentId)
          if (!asg || asg.state !== 'running') return
          let agent = null
          try { agent = ctx.agents && ctx.agents.get(childId) } catch { }
          if (agent && agent.status && agent.status !== 'idle') continue
          // 提醒前先刷新插件自动段（成员若一直没写，至少骨架是最新的）
          try { autoWriteStatus(root, view.ticket, asg) } catch { /* 写失败不影响提醒 */ }
          await deliverPrompt(
            runtime,
            parent,
            childId,
            // 提醒里带上续接线索：成员上下文可能已被压缩，brief 已丢失，这里重新给最小事实
            `${memberResumeHint(view.ticket, asg, root)}\n\n提醒：任务单 ${ticketId} 尚未收到你的汇报。请立即调用工具 jarvis_ticket（action=report, ticketId=${ticketId}, assignmentId=${assignmentId}, state=ready|progress|blocked|failed, summary=结果摘要）。`,
          )
          appendEvent(root, 'assignment.remind', { ticketId, assignmentId, childId, round: i + 1 })
        } catch { /* 提醒失败不影响主流程 */ }
      }
    })()
  }

  async function dispatch(ticket, assignment) {
    const ctx = getRuntimeContext()
    const runtime = ctx && ctx.subagents
    if (!runtime || typeof runtime !== 'object') throw new Error('DSH subagents 服务不可用')
    const provider = pickProvider(runtime)
    if (!provider) throw new Error('无可用 subagent provider（检查组合里是否挂了 subagent-spawn）')
    const parent = captainAgent()
    // v0.16.7：memberPreset 提前算——复用分支（下面）也要记进任务单用于审计。
    const _apSvc = (() => { try { const c = getRuntimeContext(); return c && typeof c.get === 'function' ? c.get('agentPresets') : null } catch { return null } })()
    const memberPreset = pickMemberPreset(_apSvc, assignment && assignment.role, (assignment && assignment.agentPreset) || '')
    const employee = await readEmployee(root, assignment.role)
    const brief = memberBrief(ticket, assignment, employee, root)
    // 第 ④ 层：派发时插件自动落一份 STATUS.md 事实骨架（成员失忆也能从这里恢复）
    try { autoWriteStatus(root, ticket, assignment) } catch { /* 写失败不影响派发 */ }

    // ── 按角色复用：同一角色只开一个子会话（用户实测要求）──────────────
    // 先看这个角色是否已有活着的子会话，有就用 followup 把新任务投进去，不新建。
    const reuseId = findReusableChild(runtime, assignment.role)
    if (reuseId) {
      try {
        const content = [
          memberResumeHint(ticket, assignment, root),
          '',
          brief,
        ].join('\n')
        await deliverPrompt(runtime, parent, reuseId, content)
        children.add(reuseId)
        record(ticket.id, assignment.id, { childId: reuseId, provider, role: assignment.role, reused: true, resumedPreset: memberPreset, startedAt: new Date().toISOString() })
        appendEvent(root, 'assignment.reused', { ticketId: ticket.id, assignmentId: assignment.id, role: assignment.role, childId: reuseId })
        watchChild(ticket.id, assignment.id, reuseId, parent)
        return reuseId
      } catch (e) {
        // 复用投递失败：**不再静默退回新建**。
        // 用户定调：不要无限创建子任务；只有 CEO 开除 → 猎头重招才能新开。
        // 投递失败通常是会话刚死/宿主暂时不可用——让它报错，由 captain 决定
        // 是「等一会重试」还是「正式开除这个角色再重招」，而不是偷偷多开一个人。
        try { appendEvent(root, 'assignment.reuse.failed', { role: assignment.role, childId: reuseId, error: String((e && e.message) || e) }) } catch { /* 审计失败忽略 */ }
        const gate = canCreateNewChild(assignment.role)
        if (!gate.allowed) {
          throw new Error(
            `派活失败：角色「${assignment.role}」的既有会话投递不进去（${String((e && e.message) || e)}），` +
            `且没有开除凭据，不能新开会话。按规则只能复用同一角色会话：` +
            `请等它恢复后重试（jarvis_ticket action=retry），或由 CEO 正式换人后重派。`
          )
        }
        // 有开除凭据：继续往下走新建流程（这是规则允许的唯一例外）
      }
    }

    // ⛔ 新建成员会话前的最后一道闸（用户定调 2026-11-18）：
    //    只有「CEO 开除 → 猎头重招」才允许。没有开除记录就到这里，说明
    //    findReusableChild 没找到可复用会话（比如 exec-map 里压根没这个角色），
    //    但**首次为该角色开单**是正常流程，不是「无端新开」——
    //    所以规则是：该角色历史上开过会话但已死/被除名，才要求开除凭据；
    //    从没开过（首次上岗）允许直接新建。
    const everHadSession = (() => {
      for (const [, slot] of Object.entries(execMap)) {
        for (const [, info] of Object.entries(slot || {})) {
          if (String(info && info.role || '') === String(assignment.role || '') && String(info && info.childId || '')) return true
        }
      }
      return false
    })()
    if (everHadSession) {
      const gate = canCreateNewChild(assignment.role)
      if (!gate.allowed) {
        throw new Error(
          `拒绝为角色「${assignment.role}」新开会话：它历史上已有成员会话，但没有开除/离任记录（${gate.reason}）。` +
          `按规则只能复用原会话排队执行。若确实要换人，请先由 CEO 开除该角色（jarvis_company actionType=employee_terminated）、` +
          `走猎头重招，再派活。`
        )
      }
      try { appendEvent(root, 'assignment.newchild.authorized', { role: assignment.role, reason: gate.reason }) } catch { /* 忽略 */ }
    }

    const label = `${labelPrefix}:${ticket.id}:${assignment.role}`
    // v0.15.30 根治：成员会话默认继承父会话(captain)预设——而 jarvis-captain 是严格顶层预设
    //   （不挂 delegation/subagent、不挂 tool-bash）→ 成员物理上没有 subagent 工具 → ponder 只能 SOLO
    //   （实证：成员会话 agentPreset=jarvis-captain、工具清单无 subagent、ponder 走 PONDER_SOLO=1）。
    // 修：显式指定成员用完整预设 jarvis-org（有 delegation[subagent→can spawn depth2]、tool-fs、bash）。
    // v0.16.2：岗位级预设——优先用「该岗位已注册的 jarvis-role-X」（CEO 用领域知识分配），回退 jarvis-org。

    const spec = {
      provider,
      label,
      request: {
        prompt: [{ type: 'text', text: brief }],
        ...(parent ? { parent } : {}),
        ...(memberPreset ? { agentPreset: memberPreset } : {}),
      },
    }
    let started
    if (typeof runtime.startActivation === 'function') {
      started = await runtime.startActivation.call(runtime, { provider, label, request: { ...spec.request }, signal: new AbortController().signal, delivery: 'parent' })
    } else if (typeof runtime.startContinuable === 'function') {
      started = await runtime.startContinuable.call(runtime, spec)
    } else if (typeof runtime.start === 'function') {
      started = await runtime.start.call(runtime, provider, spec)
    } else {
      throw new Error('宿主缺成员创建 API（startActivation/startContinuable/start 均不可用）')
    }
    const childId = started && String(started.childId || started.id || started.sessionId || '')
    if (!childId) throw new Error('成员会话已创建但未返回 childId')
    children.add(childId)
    record(ticket.id, assignment.id, { childId, provider, role: assignment.role, resumedPreset: memberPreset, startedAt: new Date().toISOString() })
    appendEvent(root, 'assignment.dispatched', { ticketId: ticket.id, assignmentId: assignment.id, role: assignment.role, childId, provider })
    watchChild(ticket.id, assignment.id, childId, parent)
    return childId
  }

  return {
    /** core 端口：开单/重试时同步回调；异步执行，失败只记事件不炸事务。 */
    start(ticket, assignment) {
      dispatch(ticket, assignment).catch((error) => {
        try {
          appendEvent(root, 'assignment.dispatch.failed', { ticketId: ticket.id, assignmentId: assignment.id, error: String((error && error.message) || error) })
        } catch { /* 审计失败忽略 */ }
      })
    },
    /** core 端口：人工停止/重试换人时取消成员会话。 */
    stop(ticket, assignment, reason) {
      const slot = execMap[ticket.id] || {}
      const rec = slot[assignment.id]
      try {
        const ctx = getRuntimeContext()
        const agent = rec && rec.childId && ctx && ctx.agents && ctx.agents.get(rec.childId)
        if (agent) agent.cancel({ kind: 'user' }, {})
      } catch { /* 取消失败忽略 */ }
      if (rec) record(ticket.id, assignment.id, { stoppedAt: new Date().toISOString(), stopReason: String(reason || '') })
    },
    /** 该会话是否本执行器派出的成员（jarvis_ticket 用它拦成员越权动作）。 */
    isChild(agentId) { return children.has(String(agentId)) },
    /**
     * 对正在跑的成员说一句话（中途干预）。
     * 返回 { ok, delivered, degraded? }；degraded=true 表示宿主不支持 steer，
     * 已退化为排队投递——调用方应如实告知用户"它要等当前这轮做完"。
     */
    async steerChild(childId, text, parentHint) {
      const body = String(text || '').trim()
      if (!body) return { ok: false, error: '要说的话是空的' }
      let runtime = null
      try { runtime = getRuntimeContext() } catch { runtime = null }
      if (!runtime) return { ok: false, error: '拿不到宿主运行时' }
      const ctxAgents = (() => { try { return runtime.get ? runtime.get('agents') : undefined } catch { return undefined } })() || (runtime.agents || undefined)
      const childAgent = (() => {
        try { return ctxAgents && typeof ctxAgents.get === 'function' ? ctxAgents.get(String(childId)) : null } catch { return null }
      })()
      // parent 用子会话自己的父链：宿主 deliverPrompt 需要 parent 来定位树。
      const parent = parentHint || (childAgent && childAgent.session && childAgent.session.header && childAgent.session.header.parentSession) || null
      const hadSteer = typeof runtime[DELIVER_PROMPT] === 'function'
      try {
        await steerPrompt(runtime, parent, String(childId), body)
        try { appendEvent(root, 'assignment.steer', { childId: String(childId), chars: body.length, degraded: !hadSteer }) } catch { /* 审计失败忽略 */ }
        return { ok: true, delivered: true, degraded: !hadSteer }
      } catch (e) {
        try { appendEvent(root, 'assignment.steer.failed', { childId: String(childId), error: String((e && e.message) || e) }) } catch { /* 忽略 */ }
        return { ok: false, error: String((e && e.message) || e) }
      }
    },
    childOf(ticketId, assignmentId) {
      const slot = execMap[ticketId] || {}
      return slot[assignmentId] ? slot[assignmentId].childId : null
    },
    /** 换人（CEO 认为该角色绩效不行时才调）：终止该角色现有子会话，
     *  并在 exec-map 里标记 retired——下次派发不会复用它，而是新建一个。
     *  正常流程不该调用：默认按角色复用同一子会话，只有绩效问题才换。 */
    retireRole(role, reason) {
      const wanted = String(role || '').trim()
      if (!wanted) return { retired: 0 }
      let retired = 0
      const ctx = (() => { try { return getRuntimeContext() } catch { return null } })()
      for (const [tid, slot] of Object.entries(execMap)) {
        for (const [aid, info] of Object.entries(slot || {})) {
          if (String(info && info.role || '') !== wanted) continue
          const childId = String(info && info.childId || '')
          if (!childId) continue
          try {
            const agent = ctx && ctx.agents && ctx.agents.get(childId)
            if (agent && typeof agent.cancel === 'function') agent.cancel({ kind: 'user' }, {})
          } catch { /* 取消失败不阻断标记 */ }
          slot[aid] = { ...info, retired: true, retiredAt: new Date().toISOString(), retireReason: String(reason || '') }
          retired++
        }
      }
      if (retired) saveExecMap(root, execMap)
      try { appendEvent(root, 'assignment.role.retired', { role: wanted, retired, reason: String(reason || '') }) } catch { /* 审计失败忽略 */ }
      return { retired }
    },

    /** 列出孤儿子会话（CEO 批准后可清理；不需要客户介入）。
     *  孤儿判据（全部机器可判，不靠模型猜）：
     *   ① 在 exec-map 里登记过 childId（说明是 jarvis 派出的）
     *   ② 会话仍活着
     *   ③ 该任务单已结束（ended）—— 任务做完会话还挂着，就是孤儿
     *   ④ 或：被标记 retired 但会话还没真正终止
     *   ⑤ 排掉：当前 CEO/captain 会话本身、正在跑活跃任务单的会话、以及当前会话
     */
    findOrphans(callerSessionId) {
      const orphans = []
      const ctx = (() => { try { return getRuntimeContext() } catch { return null } })()
      const liveIds = (() => {
        try { return new Set((ctx && ctx.agents && ctx.agents.list ? ctx.agents.list() : []).map((a) => String((a && a.session && a.session.id) || '')).filter(Boolean)) } catch { return new Set() }
      })()
      const engine = (() => { try { return getEngine && getEngine() } catch { return null } })()
      const captainIds = (() => { try { const m = _require('./gates/stage.js'); return m._captainIds(String(root)) } catch { return new Set() } })()
      const selfId = String(callerSessionId || '')
      // 收集所有登记过的 childId（取每个角色最新一条，避免同角色多条重复列出）
      const seen = new Map()
      for (const [tid, slot] of Object.entries(execMap)) {
        for (const [aid, info] of Object.entries(slot || {})) {
          const childId = String(info && info.childId || '')
          if (!childId) continue
          const at = String(info.startedAt || '')
          if (!seen.has(childId) || at > (seen.get(childId).at || '')) {
            seen.set(childId, { ticketId: tid, assignmentId: aid, role: String(info.role || ''), at, retired: !!info.retired, reused: !!info.reused })
          }
        }
      }
      for (const [childId, meta] of seen) {
        if (childId === selfId) continue                    // 不列当前会话
        if (captainIds.has(childId)) continue               // 不列 CEO 自己
        if (liveIds.has(childId) === false) {
          // 会话已经不在了：只在 exec-map 里留了记录，也要清理记录
          if (meta.retired) continue                        // 已换人的旧记录，无需再处理
          orphans.push({ childId, ...meta, reason: '会话已不存在（记录未清理）', action: 'clean_record' })
          continue
        }
        // 会话还活着：判断它对应的任务单是否已结束
        let ended = false
        try {
          const view = engine && typeof engine.view === 'function' ? engine.view(meta.ticketId) : null
          ended = !!(view && view.ticket && view.ticket.ended)
        } catch { ended = false }
        if (meta.retired) { orphans.push({ childId, ...meta, reason: '已换人但会话未终止', action: 'stop' }); continue }
        if (ended) { orphans.push({ childId, ...meta, reason: '任务已结束但会话仍挂着', action: 'stop' }); continue }
      }
      return orphans
    },

    /** 清理孤儿子会话（⚠️ 只应由 CEO/captain 调用；客户不需要介入）。
     *  @param {string[]} childIds 要清理的 childId（从 findOrphans 取；不传=全部）
     *  @param {string} reason 清理原因（写入审计）
     */
    cleanupOrphans(childIds, reason) {
      const ctx = (() => { try { return getRuntimeContext() } catch { return null } })()
      const want = Array.isArray(childIds) && childIds.length ? new Set(childIds.map(String)) : null
      const list = this.findOrphans('')
      const targets = list.filter((o) => !want || want.has(o.childId))
      let stopped = 0, recordsCleaned = 0
      for (const o of targets) {
        if (o.action === 'stop') {
          try {
            const agent = ctx && ctx.agents && ctx.agents.get(o.childId)
            if (agent && typeof agent.cancel === 'function') agent.cancel({ kind: 'user' }, {})
            stopped++
          } catch { /* 取消失败继续清记录 */ }
        }
        // 清 exec-map 里的记录（无论会话在不在，记录都该清，否则复用索引会一直翻旧账）
        for (const [tid, slot] of Object.entries(execMap)) {
          for (const [aid, info] of Object.entries(slot || {})) {
            if (String(info && info.childId || '') !== o.childId) continue
            delete slot[aid]
            recordsCleaned++
          }
          if (!Object.keys(slot || {}).length) delete execMap[tid]
        }
      }
      if (recordsCleaned) saveExecMap(root, execMap)
      try { appendEvent(root, 'assignment.orphans.cleaned', { stopped, recordsCleaned, reason: String(reason || '') }) } catch { /* 审计失败忽略 */ }
      return { stopped, recordsCleaned, total: targets.length }
    },
  }
}

/** 进程级缓存：每工作区一个 executor（children 集合与提醒循环跨工具调用保持）。 */
const _executors = new Map()
export function dshExecutorFor(projectDir, getEngine) {
  // 缓存键必须是绝对路径。传进来的 projectDir 若带相对成分（例如 '.' 或末尾带 '..'），
  // 同一工作区会算出不同的键：executor 各自持有一份 execMap 内存副本，
  // 角色会话复用（findReusableChild 按 role 反查 childId）就会查不到历史 → 每次都新开子会话。
  // path.resolve 在拿不到 path 模块时退回原字符串（宁可退化，也不能抛）。
  const p = nodePath()
  const root = p ? p.resolve(String(projectDir || '.')) : String(projectDir || '')
  let exec = _executors.get(root)
  if (!exec) {
    exec = createDshExecutor({ projectDir: root, getEngine })
    _executors.set(root, exec)
  }
  return exec
}

export { createDshExecutor }
