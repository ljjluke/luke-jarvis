/** 运行时上下文（process 级单例）+ 通用 fs 助手 + 用户工作区解析。
 *
 *  为什么单独成模块：plugin.js 里几千行工具 handler 拿不到 apply 的形参 ctx，只能从这个单例取；
 *  拆分后 `state/` / `gates/` / `tools/` 都从这里拿，**不允许各模块再存一份**（历史上同一口径写三份 = 漂移源）。
 *  行为与拆分前逐字一致（本模块只搬家，不改语义）：
 *    · resolveWorkspace 优先 exec 里的会话 cwd，其次 apply 预热，最后 process.cwd() 兜底；
 *    · getFsService 优先 exec.ctx.fs，其次宿主 ctx；
 *    · listNames/readTextSafe/hasTeamJson 兼容 mock 与真实 DSH FileSystem 两种形态。
 */
import { createRequire } from 'node:module'
const _require = createRequire(import.meta.url)

// ── ponder 技能目录解析 + 契约自检（v0.15.28 解耦：jarvis 不再内嵌 ponder，强制依赖外部实现）──
// 契约由 jarvis 定义（十阶段 + stage-*.json + step-guard.cjson），外部只负责提供实现。
// 优先级：① PONDER_SKILL_DIR 环境变量（显式）② ~/.dsh/skills/ponder（外部安装/软链，本部署主路径）③ 包内兜底。
/**
 * 解析 ponder 技能目录（绝对路径）。返回 { dir, source } 或 null。
 * source: 'env' | 'external' | 'bundled'
 */
export function resolvePonderDir(pkgRoot) {
  // v0.16.0：jarvis **不再自带 ponder**（内嵌副本已删）。思考器只认外部 provider：
  //   ① PONDER_SKILL_DIR（显式）② ~/.dsh/skills/ponder（skill 形态）③ DSH 插件形态（ponder-skill）。
  // v0.16.3：ponder 已适配为 DSH 插件。插件形态**没有 ~/.dsh/skills/ponder 目录**，其包内
  //   skills/ponder/ 只有 SKILL.md+scripts+resources（无 stages/，脚本名 step-guard.js）。
  //   探测顺序：显式 env > skill 目录 > 插件包目录；plugin 优先于 skill 仅当 env 显式指定。
  try {
    const fs = _require('node:fs')
    const path = _require('node:path')
    const os = _require('node:os')
    const dshHome = String(process.env.DSH_HOME || path.join(os.homedir(), '.dsh'))
    const envProvider = String(process.env.PONDER_PROVIDER || '').trim()
    const envDir = String(process.env.PONDER_SKILL_DIR || '').trim()
    if (envDir && fs.existsSync(envDir)) {
      return { dir: envDir, source: 'env', provider: envProvider || providerOfDir(envDir) }
    }
    if (envProvider === 'plugin' || (!envProvider && pluginLikelyInstallable())) {
      const pdir = resolvePonderPluginDir(dshHome)
      if (pdir) return { dir: pdir, source: 'plugin', provider: 'plugin' }
    }
    const skillDir = path.join(dshHome, 'skills', 'ponder')
    if (fs.existsSync(skillDir)) return { dir: skillDir, source: 'external', provider: providerOfDir(skillDir) }
    // 最后再试插件（未设 env、skill 也没装时）
    const pdir = resolvePonderPluginDir(dshHome)
    if (pdir) return { dir: pdir, source: 'plugin', provider: 'plugin' }
    void pkgRoot
  } catch { /* 解析失败 */ }
  return null
}
/** 按目录形态判断 provider（不猜路径名，看实际文件）：
 *   插件形态：scripts/step-guard.js（且无 stages/ 提示文件）
 *   skill 形态：scripts/step-guard.cjs 或 stages/*.json
 * 传入目录本身可能是插件包根（含 skills/ponder）——先下探一层再判。 */
function providerOfDir(dir) {
  try {
    const path = _require('node:path')
    const fs = _require('node:fs')
    let base = String(dir || '')
    if (!fs.existsSync(path.join(base, 'scripts')) && fs.existsSync(path.join(base, 'skills', 'ponder', 'scripts'))) {
      base = path.join(base, 'skills', 'ponder')
    }
    if (fs.existsSync(path.join(base, 'scripts', 'step-guard.js'))) return 'plugin'
    if (fs.existsSync(path.join(base, 'scripts', 'step-guard.cjs'))) return 'skill'
    if (fs.existsSync(path.join(base, 'stages'))) return 'skill'
  } catch { /* 判断失败按 skill */ }
  return 'skill'
}
/**
 * 解析已安装的 ponder-skill 插件包目录（返回其内 skills/ponder 绝对路径或 null）。
 * 探测：① 各 DSH profile 的 node_modules/ponder-skill（DSH 实际装配位置）
 *       ② PONDER_PLUGIN_DIR 显式覆盖（调试用）。
 */
export function resolvePonderPluginDir(dshHome) {
  try {
    const fs = _require('node:fs')
    const path = _require('node:path')
    const os = _require('node:os')
    const explicit = String(process.env.PONDER_PLUGIN_DIR || '').trim()
    const bases = []
    if (explicit) bases.push(explicit)
    const profiles = path.join(String(dshHome || path.join(os.homedir(), '.dsh')), 'profiles')
    try {
      for (const name of fs.readdirSync(profiles)) {
        if (name === 'node_modules' || name.startsWith('.')) continue
        bases.push(path.join(profiles, name, 'node_modules', 'ponder-skill'))
      }
    } catch { /* 无 profiles */ }
    for (const base of bases) {
      const candidates = [path.join(base, 'skills', 'ponder'), base]
      for (const c of candidates) {
        try {
          if (fs.existsSync(path.join(c, 'SKILL.md')) && fs.existsSync(path.join(c, 'scripts'))) return c
        } catch { /* 下一个 */ }
      }
    }
  } catch { /* 探测失败 */ }
  return null
}
/** 是否存在任何可用的 ponder 实现（skill 目录或插件包）。 */
function pluginLikelyInstallable() {
  try {
    return resolvePonderPluginDir(String(process.env.DSH_HOME || '').trim() || undefined) !== null
  } catch { return false }
}

/**
 * 代码判定「当前是否处于增强思考节点」（v0.16.0，替代把判定写进提示词）。
 * 输入：任务单 + 当前阶段；输出：'enhanced'（必须真跑思考器）| 'light'（自检三条即可）。
 * 判据（全代码，不靠模型自评）：
 *   · 任务单 meta.route / stakes 显式指定优先（captain 派活时定死，成员不能改）
 *   · complex / stakes=high → enhanced
 *   · 评审/复核/判定类任务（subject 含 判定/复核/评估/对撞/终稿/审计）→ enhanced
 *   · 其余 standard → enhanced（缺省从严：宁可多想，不放过）
 *   · easy-direct → light
 */
export function thinkNodeKind(ticket, stage) {
  const t = ticket || {}
  const meta = t.meta || {}
  const route = String(meta.route || meta.difficulty || '').trim().toLowerCase()
  const stakes = String(meta.stakes || t.stakes || '').trim().toLowerCase()
  const subj = String(t.title || t.subject || '')
  if (route === 'easy-direct' || route === 'easy') return 'light'
  if (route === 'complex' || stakes === 'high') return 'enhanced'
  if (route === 'standard') return 'enhanced'
  // 无显式档位：按任务性质判
  if (/判定|复核|评估|对撞|终稿|审计|验收|裁决|方案设计|需求|风险|设计/i.test(subj)) return 'enhanced'
  if (String(stage || '').toLowerCase() === 'design' || String(stage || '').toLowerCase() === 'close') return 'enhanced'
  return 'enhanced' // 缺省从严
}

/**
 * 校验 ponder 目录是否满足 jarvis 的 stage 契约。
 * 契约：stages/ 下 ≥ 9 个 *.json（十阶段缺一不可）+ scripts/step-guard.cjs 存在。
 * 返回 { ok, stages, hasStepGuard, dir, reason }。
 */
export function ponderContractOk(dir) {
  const out = { ok: false, stages: 0, hasStepGuard: false, provider: 'unknown', dir: String(dir || ''), reason: '' }
  if (!dir) { out.reason = 'ponder 目录为空（未解析到外部 ponder）'; return out }
  try {
    const fs = _require('node:fs')
    const path = _require('node:path')
    // v0.16.3：两种实现形态都要能通过契约自检
    //   · skill 形态：dir/stages/*.json(≥9) + dir/scripts/step-guard.cjs
    //   · 插件形态：dir = <pkg>/skills/ponder，只有 SKILL.md + scripts/step-guard.js + resources/
    //     （十阶段顺序由 step-guard.js 导出 STEPS 硬编码作为单一真源，没有 stages/ 提示文件）
    out.provider = providerOfDir(dir)
    const guardJs = fs.existsSync(path.join(dir, 'scripts', 'step-guard.js'))
    const guardCjs = fs.existsSync(path.join(dir, 'scripts', 'step-guard.cjs'))
    out.hasStepGuard = guardJs || guardCjs
    try {
      out.stages = fs.readdirSync(path.join(dir, 'stages')).filter((f) => String(f).endsWith('.json')).length
    } catch { out.stages = 0 }
    if (out.provider === 'plugin') {
      // 插件形态：SKILL.md + step-guard.js + 十阶段常量可加载 即视为契约完整
      let stepsOk = false
      try {
        const stepsSrc = fs.readFileSync(path.join(dir, 'scripts', 'step-guard.js'), 'utf8')
        stepsOk = (stepsSrc.match(/var STEPS = \[(.*?)\]/) || stepsSrc.match(/const STEPS = \[(.*?)\]/) || [])
          .slice(1, 2).join('').split(',').filter((x) => x.trim()).length === 10
      } catch { stepsOk = false }
      out.ok = fs.existsSync(path.join(dir, 'SKILL.md')) && out.hasStepGuard && stepsOk
      if (!out.ok) out.reason = '插件形态 ponder 契约不完整（需 SKILL.md + scripts/step-guard.js + 十阶段定义）'
      return out
    }
    out.ok = out.stages >= 9 && out.hasStepGuard
    if (!out.ok) {
      if (out.stages < 9) out.reason = `stages/ 只有 ${out.stages} 个 *.json（契约要求 ≥9）`
      else if (!out.hasStepGuard) out.reason = '缺 scripts/step-guard.cjs（无法跑十阶段/核验）'
    }
  } catch (e) { out.reason = String((e && e.message) || e) }
  return out
}


// ── 用户工作区解析（修复：插件原用 process.cwd()=服务进程目录，不是用户工作区
//    ——导致 jarvis_board/company-state/记忆写到 /root/.dsh/profiles/web/.jarvis/
//    而非项目 <workspace>/.jarvis/（用户实测"交付了但文件不存在"=路径漂移）；
//    正确方式=从当前会话 header.cwd 拿用户工作区（agent-teams 同款），process.cwd 仅兜底）──
let _resolvedWorkspace = null
let moduleCtx = null
let latestExec = null // 最近一次工具调用的 exec（供全局路径函数取会话 cwd）
const jarvisSessions = new Set()

/** apply 时注入宿主 ctx（= 拆分前的 `moduleCtx = ctx`）。 */
export function setRuntimeContext(ctx) { moduleCtx = ctx }
/** 记录一次工具调用的 exec（= 拆分前的 `latestExec = latestExec || exec`，保持「首次为准」语义）。 */
/** 记住最近一次工具 exec（供无 exec 的路径解析工作区）。
 *  修复：旧实现 `latestExec = latestExec || exec` 是「首次生效」，之后再也不更新——
 *  多会话下所有后续调用都按第一个会话的 cwd 解析（能力台/HTTP 命令会写错项目）。 */
export function rememberExec(exec) { if (exec) latestExec = exec }
/** 读宿主 ctx（= 拆分前的 moduleCtx；只读，改它必须走 setRuntimeContext）。 */
export function getRuntimeContext() { return moduleCtx }
/** 最近一次工具 exec（= 拆分前的 latestExec）。 */
export function getLatestExec() { return latestExec }
/** 该会话是否用过 jarvis_* 工具（流程闸据此判定「jarvis 模式」，不依赖 .jarvis 目录是否已建）。 */
export function markJarvisSession(sid) { if (sid) jarvisSessions.add(String(sid)) }
export function isJarvisSession(sid) { return jarvisSessions.has(String(sid)) }
/** 已解析（含预热）的工作区（= 拆分前的 _resolvedWorkspace，仅供兜底读）。 */
export function getResolvedWorkspace() { return _resolvedWorkspace }

/**
 * F4b-p1：统一「列目录名」——支持 list(dir) 与 DSH FileSystem 的 resolve(dir)+listDir(target) 两种形态。
 * 返回 string[]（空数组=目录存在但为空）；返回 null=查不了（服务缺失/后端异常）→ 调用方按各自语义降级。
 * 为什么必须统一：六个审计函数原来都以 typeof fsSvc.list === 'function' 为前置，真实 FileSystem 没有 list
 * → 它们在 GUI 环境恒走「良性默认」分支（开工须知/人才层/自领/卡死/ponder核验/覆盖六闸形同不存在）。
 */
export async function listNames(fsSvc, dir) {
  if (!fsSvc) return null
  try {
    if (typeof fsSvc.list === 'function') {
      const n = await fsSvc.list(dir)
      return Array.isArray(n) ? n.map(String) : []
    }
    if (typeof fsSvc.resolve === 'function' && typeof fsSvc.listDir === 'function') {
      let target
      try { target = await fsSvc.resolve(dir) } catch { return null }
      if (!target) return []
      const entries = await fsSvc.listDir(target)
      return (Array.isArray(entries) ? entries : []).map((e) => String(e && e.name !== undefined ? e.name : e))
    }
    return null
  } catch { return null }
}
/**
 * F4b-p2：安全读文本——真实 FileSystem 的 readText 需要 FsTarget（先 resolve），
 * 旧代码直接传字符串路径 → 抛错被 catch 吞 → 审计函数「什么都没查」却返回良性结果（同 fail-open 家族缺陷）。
 * 兼容 mock（readText 直接吃字符串）：先试 resolve 后的 target，失败再回退原字符串。
 */
export async function readTextSafe(fsSvc, absPath) {
  if (!fsSvc || typeof fsSvc.readText !== 'function') return null
  let first = absPath
  if (typeof fsSvc.resolve === 'function') {
    try { const t = await fsSvc.resolve(absPath); if (t) first = t } catch { /* 保留字符串再试 */ }
  }
  try {
    const text = await fsSvc.readText(first)
    if (text) return text
  } catch { /* 再试原字符串（mock 形态） */ }
  if (first !== absPath) {
    try {
      const text = await fsSvc.readText(absPath)
      if (text) return text
    } catch { /* 放弃 */ }
  }
  return null
}
/** 判断 .agent-teams 下是否有 team.json（真实布局 .agent-teams/<团队>/team.json，不是平铺；平铺兼容） */
export async function hasTeamJson(fsSvc, teamsDir) {
  const names = await listNames(fsSvc, teamsDir)
  if (names === null) return null // 查不了 → 调用方按 fail-open 处理
  if (names.includes('team.json')) return true
  for (const name of names) {
    const inner = await listNames(fsSvc, teamsDir + '/' + name)
    if (inner && inner.includes('team.json')) return true
  }
  return false
}
// ══════════════════════════════════════════════════════════════════════════════════
// T11：PixOffice relay 协议（方案B）——把 company-state 投影成「场景快照帧 + 命令」
//
// 上游事实（T9 逆向实测）：页面 EventSource(<relayUrl>/api/pixoffice/events?...)，只认 onmessage、
// 单帧 JSON（>512KB 丢弃）；快照里 employees[].sceneActorId 必须落在 readActors() 的演员集合内，
// 否则 INVALID_BINDING 整批丢弃；seq 必填且单调，同 seq 内容变 → 409；无 actor.create 命令，
// 员工只能靠快照 initialize 一次性换绑。
// 纯函数集中在这里，便于单测与探针脚本复用（不做 IO）。
// ══════════════════════════════════════════════════════════════════════════════════


/**
 * F4b：统一取 fs 服务。**模块级工具 handler 拿不到 apply 的形参 ctx**（裸 `ctx` 会 ReferenceError 被 catch 吞掉 →
 * fsSvc 恒 null → hasGlob fail-open → 闸变空壳）。优先级：exec.ctx.fs > moduleCtx.fs > moduleCtx.get('fs')。
 * 取不到返回 null（由 hasGlob/各审计函数按各自语义降级，绝不静默抛错）。
 */
export function getFsService(exec) {
  const pick = (holder) => {
    if (!holder) return null
    try {
      const direct = typeof holder.fs === 'object' && holder.fs ? holder.fs : null
      if (direct && typeof direct.resolve === 'function') return direct
    } catch { /* 继续 */ }
    try {
      const viaGet = typeof holder.get === 'function' ? holder.get('fs') : null
      if (viaGet && typeof viaGet.resolve === 'function') return viaGet
    } catch { /* 继续 */ }
    return null
  }
  try {
    const fromExec = pick(exec && exec.ctx)
    if (fromExec) return fromExec
  } catch { /* 继续 */ }
  try { return pick(moduleCtx) } catch { return null }
}

/**
 * 解析工作区。优先级（越低越不可信，越靠后）：
 *   ① exec.agent.session.header.cwd —— 本次调用的会话（最权威）
 *   ② ctx scope 指向的 agent 的 cwd —— 当前插件上下文所属会话
 *   ③ 最近一次工具调用（rememberExec 在工具体执行前写入，UI 能力台也走这里）
 *   ④ _resolvedWorkspace（apply 期预热：**已知会漂移**——systemd 下可能预热成 '/'，不能压过真实会话）
 *   ⑤ agents.list() 最后一个会话
 *   ⑥ process.cwd
 * 为什么把 ④ 降到 ②③ 之后：能力台/HTTP 命令没有 exec，旧实现会拿预热的 '/' 或 profile 目录，
 * 导致「闸按 A 项目判、文件写 B 项目」——多会话/多项目下必现的错位。
 */
export function resolveWorkspace(ctx, exec) {
  const cwdOf = (a) => {
    try {
      const w = a && a.session && a.session.header && a.session.header.cwd
      return w && typeof w === 'string' && w.length > 0 ? w : ''
    } catch { return '' }
  }
  if (exec) {
    try {
      // 工具调用标准：exec.agent = 调用工具的会话 agent（agent-teams 同款）
      const agent = exec.agent || (exec.session && { session: exec.session })
      const w = cwdOf(agent)
      if (w) return w
    } catch { /* 拿不到则继续 */ }
  }
  try {
    const agents = ctx && typeof ctx.get === 'function' ? ctx.get('agents') : undefined
    const me = agents && typeof agents.get === 'function'
      ? (agents.get(ctx.scope?.sessionId) || agents.get(ctx.sessionId))
      : undefined
    const w = cwdOf(me)
    if (w) return w
  } catch { /* 继续 */ }
  const latest = typeof getLatestExec === 'function' ? getLatestExec() : null
  const latestAgent = latest && (latest.agent || (latest.session && { session: latest.session }))
  const latestCwd = cwdOf(latestAgent)
  if (latestCwd) {
    // 只信「还活着的会话」的 last exec：残留的旧 exec（会话已关/跨项目）会把解析带到别的项目。
    // 没有 agents 服务（纯单测/无宿主）时按可信处理。
    const agents = ctx && typeof ctx.get === 'function' ? ctx.get('agents') : undefined
    if (!agents || typeof agents.get !== 'function') return latestCwd
    const sid = ((latestAgent && latestAgent.session && latestAgent.session.id) || '')
    if (!sid || agents.get(sid)) return latestCwd
    /* 会话已不在 → 落到下面的兜底（缓存/agents.list/process.cwd） */
  }
  if (_resolvedWorkspace) return _resolvedWorkspace
  try {
    const agents = ctx && typeof ctx.get === 'function' ? ctx.get('agents') : undefined
    const list = agents && typeof agents.list === 'function' ? agents.list() : []
    const last = Array.isArray(list) && list.length ? list[list.length - 1] : undefined
    const w = cwdOf(last)
    if (w) return w
  } catch { /* 拿不到会话则用兜底 */ }
  return (typeof process !== 'undefined' && process.cwd ? process.cwd() : '')
}

/**
 * D7：jarvis_ponder_check 核验记录的落盘项目目录（纯函数，可单测）。
 * 来源优先级（显式 > 会话 > 进程兜底）：
 *   ① args.projectDir（调用方显式指定，最可信）
 *   ② exec.agent.session.header.cwd（本次调用的会话工作区=用户真实工作区）
 *   ③ resolveWorkspace(moduleCtx)（进程级单例兜底——**已知会漂移**：成员会话曾把记录写到 profile 目录）
 *   ④ '.'（最后一档，保证不抛错）
 * 缺陷实证（D7）：原实现直接用 ③，记录落到 /root/.dsh/profiles/web/.jarvis/docs/ponder-verify，
 * 而收口闸/flowguard 读的是「会话 cwd 下的 .jarvis/docs/ponder-verify」→ 读不到记录 → 交活被误拒。
 */
export function ponderVerifyProjectDir(args, exec) {
  try {
    const explicit = String((args && args.projectDir) || '').trim()
    if (explicit) return explicit
  } catch { /* 继续下一档 */ }
  try {
    const agent = exec && (exec.agent || (exec.session && { session: exec.session }))
    const w = agent && agent.session && agent.session.header && agent.session.header.cwd
    if (w && typeof w === 'string' && w.length > 0) return w
  } catch { /* 继续下一档 */ }
  return resolveWorkspace(moduleCtx) || '.'
}
