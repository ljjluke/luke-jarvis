/**
 * luke-jarvis · Jarvis 数字员工公司核心插件（Host）
 *
 * 真实可发布的 Cordis 插件形态：npm 包默认导出插件定义，通过
 * package.json 的 `dsh.bundle.patch` → cordis.patch.yml 挂载。
 *
 * 注册内容（全部用宿主服务，非动态 harness）：
 *   - tools.register（jarvis_project / jarvis_distill / jarvis_review / jarvis_think）
 *   - commands.register（/jarvis 命令）
 *
 * ⚠️ 防 bug 铁律（内嵌代码，安装即生效）：
 *   1. jarvis_distill 校验角色卡：六段式必含、CEO 卡必含协同架构、必含真实 source、必含防冒名声明；
 *      任缺 → 不通过，禁止注入。
 *   2. 绝不直接复用旧卡：只提供"现场 web 蒸馏"路径，无任何"取旧卡"分支。
 *   3. 真实优先：所有工具输出强制"角色卡只提供思考框架，判断必须基于真实情况"。
 *
 * 生命周期：所有注册用 ctx.effect 包裹（register 返回 disposer），插件停止/更新时自动清理。
 */



import { execSync, execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { toPixOfficeSnapshot, deriveEmployeeFacts } from './office-bridge.js'
import { Engine, reasonText } from './core/index.js'
import { JsonTicketRepositories } from './adapters/json-tickets.js'
import { dshExecutorFor } from './adapters/dsh-executor.js'
import { collect, listTrash } from './adapters/trash.js'
import { SECTIONS, EVIDENCE_SECTIONS, COLLAB_FOUR, checkCollabHealth, validateCardShape, assessCardDepth, distillGuide, identifyIndustry, checkContentFingerprint } from './distill/index.js'
import { JARVIS_SYSTEM_PROTOCOL, JARVIS_CULTURE } from './protocol/index.js'
import { COORD_TASK_RE, TERMINAL_TASK_STATUS, ACTIVE_TEAM_MARKER_TTL_MS, ACTIVE_TEAM_MAX_AGE_MS, ARCHIVED_TEAM_RE, resolveOwnedTeams, looksLikePluginRepo, stateRootConflict, writeActiveTeamMarker } from './gates/ownership.js'
import { restoreRolePresets, rolePresetsStorePath } from './presets-role.js'
import { setRuntimeContext, rememberExec, getRuntimeContext, getLatestExec, getResolvedWorkspace, resolveWorkspace, ponderVerifyProjectDir, getFsService, listNames, readTextSafe, hasTeamJson, markJarvisSession, isJarvisSession, resolvePonderDir, ponderContractOk } from './runtime.js'
import { boardFilePath, readBoardItems, writeBoardItems, nextBoardId } from './state/board.js'
import { companyStateFile, readCompanyState, writeCompanyState, syncCompanyState } from './state/company.js'
import { setSelfEvolutionConfig, bindSelfEvolutionLive } from './state/selfconfig.js'
import { bindPluginConfig, readConfigValue } from './state/liveconfig.js'
import { auditTeamBriefs, auditCaptainOwnedTasks, auditStaleTasks, checkTalentPreconditions, checkPonderVerify, checkCoverageGate, hasGlob, _dropMissing } from './gates/audit.js'
import { MEMORY_MAX_AGE_MS, checkMemoryFresh, _readGates, _memoryState, recordGate, _flowState } from './gates/store.js'
import { JARVIS_STAGES, STAGE_LABELS, STAGE_GATE, STAGE_DENY, PAID_WORK_TOOLS, computeStage, renderStage, jarvisStageGate, captainExecutionGuard } from './gates/stage.js'
import { TEAM_TOOLS, jarvisFlowGuard } from './gates/flow.js'
import { jarvisPrecheck } from './gates/precheck.js'
import { PIXOFFICE_ACTOR_IDS, PIXOFFICE_EVENT_KINDS, PIXOFFICE_COMMANDS, PIXOFFICE_LIMITS, normalizeEventKind, buildPixOfficeFrame, validatePixOfficeFrame, sseFrameString, relaySeqDecision, frameHash, validatePixOfficeCommand } from './pixoffice/index.js'
// 保持对外导入面不变（test/plugin.test.js 等直接 import 这些名字）
export { checkCollabHealth, validateCardShape, assessCardDepth, distillGuide, identifyIndustry } from './distill/index.js'
export { JARVIS_SYSTEM_PROTOCOL, JARVIS_CULTURE } from './protocol/index.js'
export { COORD_TASK_RE, TERMINAL_TASK_STATUS, ACTIVE_TEAM_MARKER_TTL_MS, ACTIVE_TEAM_MAX_AGE_MS, resolveOwnedTeams, looksLikePluginRepo, stateRootConflict, writeActiveTeamMarker } from './gates/ownership.js'
export { resolveWorkspace, ponderVerifyProjectDir, getFsService, listNames, readTextSafe, hasTeamJson } from './runtime.js'
export { boardFilePath, readBoardItems, writeBoardItems, nextBoardId } from './state/board.js'
export { companyStateFile, readCompanyState, writeCompanyState, syncCompanyState } from './state/company.js'
export { auditTeamBriefs, auditCaptainOwnedTasks, auditStaleTasks, checkTalentPreconditions, checkPonderVerify, checkCoverageGate, hasGlob } from './gates/audit.js'
export { MEMORY_MAX_AGE_MS, checkMemoryFresh, recordGate } from './gates/store.js'
export { JARVIS_STAGES, STAGE_LABELS, STAGE_GATE, STAGE_DENY, PAID_WORK_TOOLS, PRODUCT_STAGE, productStageOf, isReadOnlyShell, computeStage, renderStage, jarvisStageGate, captainExecutionGuard } from './gates/stage.js'
export { TEAM_TOOLS, jarvisFlowGuard } from './gates/flow.js'
// jarvisPrecheck 也在 apply 里注册为 guard（第 1 个跑），导出以便测试断言注册顺序与拦截行为。
export { jarvisPrecheck } from './gates/precheck.js'
export { PIXOFFICE_ACTOR_IDS, PIXOFFICE_EVENT_KINDS, PIXOFFICE_COMMANDS, PIXOFFICE_LIMITS, normalizeEventKind, buildPixOfficeFrame, validatePixOfficeFrame, sseFrameString, relaySeqDecision, frameHash, validatePixOfficeCommand } from './pixoffice/index.js'
const _require = createRequire(import.meta.url)


/** 全局协作健康检查：依赖图是否闭环/孤立/有升级路径。 */
import { TOOLS, ensureAgentStageSection } from './tools/index.js'
import { bindJarvisPermission } from './adapters/permission.js'
import { buildSnapshot, snapshotSummary, SNAPSHOT_SCHEMA } from './state/snapshot.js'
import { maybeAutoGc } from './tools/gc.js'
import { appendEvent, readEvents } from './state/events.js'
import { VOICE_PRESETS, normalizeVoiceState, publicVoiceState, publicVoiceConfig, readVoiceConfig, readVoiceConfigRaw, resolveActiveVoice, saveVoiceConfig, speechEndpoint, personaLine } from './state/voice.js'
import { pickAgent, runCommand, sessionFacts, toolSpecs } from './state/command.js'
import { deliverChat } from './state/chat.js'
// 管家人格台词（P0-3）：前端/后端播报共用；测试直接 import 自 plugin.js（导入面稳定）
export { personaLine } from './state/voice.js'

// 对外导入面不变：30 个工具汇总在 tools/index.js，这里 re-export（test/plugin.test.js 直接 import TOOLS）
export { TOOLS }
// ── jarvis_flowguard 辅助函数（模块级，TOOLS 数组外）──
/** F4：在**调用方数组上原地**删除满足 pred 的缺项（`missing = missing.filter(...)` 只是参数重绑定，
 *  pre 项永远留在 handler 的数组里 → decompose/design/build/execute 恒 BLOCKED）。
 *  handler 侧也兼容「check 返回新数组」的写法（返回数组则整体替换）。 */
/** /jarvis 命令执行：需求分级 → 返回真实执行产物（含蒸馏/流程/沉淀指令），不再是占位文本 */
export function jarvisCommand(requirement) {
  const text = String(requirement ?? '').trim()
  if (!text) return { content: '用法：/jarvis <需求描述>（可模糊）；续跑用 /jarvis 继续 <上次的工作>' }
  const strict = [
    '【严格模式 · 用户显式调用 /jarvis 时不可违反】',
    '• 能力自检（第一步）：确认可用工具里有 jarvis_flowguard / jarvis_project / jarvis_distill / jarvis_distill_guide / jarvis_member_brief / jarvis_ponder_check / jarvis_coverage / jarvis_board 等 jarvis_* 工具；缺任一 = jarvis 能力未注册 → 明确告知用户「jarvis 能力未注册（插件/预设问题），请检查 luke-jarvis 是否装入当前预设」并停止，禁止用普通会话硬做（否则=跳过 jarvis 能力）。',
    '• 顶层只做四件事：接单判领域 / 派发任务 / 盯控与裁决 / 回显结果。绝不亲自实现、测试、写代码、改文件、跑数据——顶层亲自干 = 缺陷。',
    '• 执行一律由团队成员完成：任务用 jarvis_ticket（action=open/adjudicate）开单——开单即自动派成员子会话真执行；卡住/失败的单用 jarvis_ticket（action=retry）重派，禁止顶层自己顶替。',
    '• 每步过闸：jarvis_flowguard(step=clarify/decompose/design/build/execute/close)；execute 阶段出现「captain 自领未完成任务」或「疑似卡死任务」= BLOCKED，先处理（reassign/换人）再继续。',
  ].join('\n')
  // 续跑意图（/jarvis 继续 / 接着上次 / resume）——绝不能当"模糊需求"反问用户（实测旧版会把"继续"判成模糊）
  if (/^(继续|接着|续跑|续做|接续|resume|continue)/i.test(text)) {
    const resumeActions = [
      '⓪ **先读现状，不许凭记忆猜**：`jarvis_store(mode=check)` 看记忆库；读 `.jarvis/project.md` / `.jarvis/board.json` / `.jarvis/lessons.md`；`jarvis_ticket（action=list）`看任务单与未完成清单',
      '① **判你的身份**：你是该团队 captain（回到原会话续跑）→ 直接调度；**不是 captain（新会话）→ agent-teams 绑定 captainSessionId，你无法接管旧团队** → 明确告知用户「请回原 captain 会话续跑，或授权我新建团队」，不许假装接管',
      '② **处理卡死任务**：未完成里 `claimed` 未交付 / `attempt≥4` 产出为空 → `jarvis_ticket（action=retry）`重派（**顶层不得自己顶替**）',
      '③ **过闸**：`jarvis_flowguard(step=execute)`——缺前置产物 = BLOCKED，先补齐；出现「captain 自领任务/卡死任务」= BLOCKED，先处理',
      '④ **续跑**：把"下一步该谁做什么"用 `jarvis_ticket（action=open）`开单派给成员（开单即派单，成员以 jarvis_ticket report 回报），盯控到完成；顶层只派发/盯控/回显',
    ]
    return {
      content: `已识别为「续跑」意图[${text.slice(0, 120)}]。\n⚠️ 续跑 ≠ 新需求：**不要重新判领域、不要重新建队**，先读现状再接着做。\n\n${strict}\n\n【接下来 5 分钟该做什么（照做即可）】\n${resumeActions.join('\n')}\n\n（续跑别的项目：先 cd 到该项目工作区——jarvis 读的是当前工作区 .jarvis/ 记忆。）`,
    }
  }
  const hit = identifyIndustry(text)
  const vague = hit.vague
  // 判领域分支：判不出 → 请用户说具体想干什么；能判 → 走猎头→CEO→专家流程
  let actions = []
  let guidance = ''
  if (vague) {
    // 判不出领域方向（乱用/你好/做个东西）→ 请用户说详细点，从描述判断领域
    actions = [
      '⓪ **先提问（不是干等）**：用 `ask_user_question` 请用户说具体想干什么（想做什么/解决什么问题/给谁用——不用问"哪个领域"这种抽象问题），从回答判断领域方向；再按角色卡专业视角追问细节直到无疑问',
      '① 回复用户：「你想做什么/解决什么问题/给谁用？能具体说说吗」——请用户说详细点',
      '② 从用户的具体描述判断领域方向（如"给员工做考勤"→软件/HR；"养鸡场自动喂食"→农业/自动化）——循环请补充说到能判出',
      '③ 领域判出后 → 蒸馏该领域猎头（人才调度层）→ 猎头供该领域 CEO → CEO 分析需求定一个领域专家 → 双人打磨需求（继续问直到无疑问）',
    ]
    guidance = '⚠️ 判不出领域方向（需求太模糊/无领域线索）——先用 ask_user_question 请用户说具体想干什么（说详细点），从中判断领域，再启动人才'
  } else {
    // 领域可判（或小需求）→ 走完整人才流程；但**第一步永远是按角色卡深度思考需求，真疑问才问，不是机械提问**（lyj 教训：详细需求 0 思考直接开干；用户要求"要的是真正的思考，不是必须问问题——需求很详细也可能没问题"）
    actions = [
      '⓪ **第一步：按角色卡深度思考需求（强制，不是机械提问）**：CEO+领域专家先按各自角色卡专业视角把需求真正想一遍——产出"我的理解 + 我的真疑问清单"；**有真疑问才用 `ask_user_question` 问用户**（问尽所有真疑问、不设数量上限，只问真拿不准的：为谁/边界/优先级/约束/专业盲点），**思考后确实无疑问（需求详细自洽）就直接进下一步，不许硬凑问题打扰用户**；用户回答前涉及该疑问的功能暂停、不猜着做；**没经过角色卡深度思考就建队 = 缺陷**',
      '① 蒸馏该领域猎头（人才调度层——蒸馏自该领域知名猎头/人才寻访权威，过 distill 双闸）',
      '② 猎头供该领域 CEO（按岗位画像找最合适的带队大佬）→ 贾维斯确认',
      '③ CEO 分析需求 → 向猎头定一个领域专家搭档 → 猎头调度给 CEO 确认',
      '④ **全体开会畅所欲言（头脑风暴）+ 归拢**：每个角色（含 CEO+专家+团队）先各自 ponder 理解需求（有自己的见解）→ 全体开会按各自角色工作方式风格自由发言、互相碰撞、挑战用户信息 → **会议后归拢**成"内部共识 + 分歧点 + 待用户确认清单"（写贾维斯公屏）→ 真疑问才用 `ask_user_question` 问用户（问尽所有真疑问、不设数量上限）；**若 ⓪ 已思考过且无疑问则复用结论，不重复问** → 需求清晰',
      '⑤ 需求无问题 → CEO+专家定团队规模/人员列表 → 猎头逐个调度 → CEO+专家确认够格 → kickoff 开工',
      '⑥ **每步过「步骤守卫」jarvis_flowguard（"每个步骤必须执行"——用户强调，不可跳过）**：进 拆解/方案/建队/执行/收口 每个阶段前，先 `jarvis_flowguard(step=<阶段>)` 检查前置产物，**缺 = BLOCKED = 不许进下一步，先补齐**（需求规格→任务编排→方案设计→开工须知→黑板/差异销项——前一步产物没齐，后一步不许开工）；**每个阶段产物没齐就往下走 = 跳步 = 缺陷**',
    ]
    guidance = hit.domainDeterminable ? '✅ 领域可从文本判断，启动人才流程（**注意：先按角色卡思考需求、真疑问才问，再建队；每个阶段过 jarvis_flowguard 步骤守卫，缺前置产物=BLOCKED 不许跳过**）' : '（小需求/无领域线索但可直接做——按需走或直接做，但有真疑问就先问；每个阶段过 jarvis_flowguard 步骤守卫）'
  }
  return {
    content: `已收到需求[${text.slice(0, 120)}]。\n${guidance}\n\n${strict}\n\n【接下来 5 分钟该做什么（照做即可）】\n${actions.join('\n')}\n\n（完整协议见 jarvis 技能：核心协议 5 步主干 + 判领域/猎头调度/CEO+专家打磨/三产物闸/测试返工/收口核对。铁律：真实优先不编造；做客户要的；卡不贵多贵有用。）`,
  }
}


// 声明注入：apply 在 tools 服务就绪后才执行（修复"服务不可用导致工具未注册"）
export const inject = ['tools', 'webServer', 'agents', 'systemPrompt', 'subagents', 'agentPresets']

// ── DSH 设置面板：Config schema（设置 → 内置插件 → luke-jarvis → 配置卡片）──
// 约定与 @nanmicoder/dsh-agent-teams 一致：@deepseek-ai/schemastery 的 z.object 导出 Config。
// 注意：这里声明的每一项都在 apply 里真实生效，不做"假设置"。
// volatile：DSH 只为带 .volatile() 字段的 entry 派生 settings 命名空间（配置卡片的数据源），
// 且面板保存后实时生效、无需重启。volatile 字段在 apply 里是 { get() } 引用，
// 由 state/liveconfig.js 桥接成 PLUGIN_CONFIG 的实时 getter（测试裸值兼容）。
import z from '@deepseek-ai/schemastery'
export const Config = z.object({
  /** 默认 UI：wings = 全息 Wings（3D 核心 + 真实任务点）；legacy = v2 数据适配页。 */
  ui: z.union([z.const('wings'), z.const('legacy')]).default('wings').volatile(),
  /** 默认工作区：HTTP 接口解析不到会话 cwd 时的回退项目目录（留空 = process.cwd()）。 */
  defaultWorkspace: z.string().default('').volatile(),
  /** 助手名字：界面称呼与语音唤醒词（默认 Jarvis），设置里可自定义。 */
  name: z.string().default('Jarvis').volatile(),
  /** 增强界面语言：zh=纯中文 / en=纯英文（Wings 页全量国际化）。 */
  lang: z.union([z.const('zh'), z.const('en')]).default('zh').volatile(),
  /** 语音沟通模式：开启后可与小云语音对话并接收语音汇报（关闭仅停播报，不影响其他功能）。 */
  voiceEnabled: z.boolean().default(true).volatile(),
  /** 可选 API token（默认关闭 = 空串放行，不破坏 curl/本机体验）。
   *  非空时所有 /api/jarvis|/api/luke-jarvis|/api/pixoffice 数据接口都要求
   *  `x-jarvis-token` 头或 `authorization: Bearer <token>`，否则 401；静态页面路由不拦。 */
  apiToken: z.string().default('').volatile(),
  /** 语音（TTS）默认值：voice.json 已保存的值优先，缺省字段用这里兜底。apiKey 只写 voice.json，不进设置面板。 */
  voice: z.object({
    active: z.string().default(''),
    providers: z.array(z.object({
      name: z.string().default(''),
      protocol: z.union([z.const('browser'), z.const('openai'), z.const('aliyun')]).default('openai'),
      baseUrl: z.string().default(''),
      apiKey: z.string().default(''),
      model: z.string().default(''),
      voice: z.string().default('nova'),
      speed: z.number().min(0.5).max(1.5).default(0.95),
    })).default([]),
  }).default({}).volatile(),
  /** 实例角色：user=用户实例（上报+检测升级）/ dev=研发实例（工作区=源码仓，解锁 issue 巡检+修复链路）。 */
  workspaceMode: z.union([z.const('user'), z.const('dev')]).default('user').volatile(),
  /** 自进化闭环：GitHub issue 上报/巡检/稳定版检测（docs/设计-GitHub自进化闭环.md）。token 建议只给 repo 权限。 */
  selfEvolution: z.object({
    githubRepo: z.string().default('ljjluke/luke-jarvis'),
    githubToken: z.string().default(''),
    reportMode: z.union([z.const('confirm'), z.const('auto')]).default('confirm'),
    approvalRequired: z.boolean().default(true),
    releaseChannel: z.union([z.const('stable'), z.const('latest')]).default('stable'),
  }).default({}).volatile(),
}).default({})

/** apply 期落定的运行配置（模块级，供路由/接口读取）。 */
const PLUGIN_CONFIG = { ui: 'wings', defaultWorkspace: '', name: 'Jarvis', lang: 'zh', voiceEnabled: true, voice: null, apiToken: '' }

// PixOffice 快照 seq 兜底：以进程启动时间为基线（秒），重启后仍单调递增，
// 避免依赖无人写入的 state.__seq 导致 SSE 序号回退。
const OFFICE_SEQ_BASE = Math.floor(Date.now() / 1000)
let officeSeq = 0



/**
 * 路由期工作区解析（HTTP handler 没有 exec，不能只靠 apply 期单例）。
 * 顺序：?workspace=<真实路径> > agents.list() 里的会话 cwd > 最近一次工具调用的会话 cwd > 单例。
 * 背景：systemd 起服务时 process.cwd()='/'，apply 期预热会缓存 '/'，导致
 *       /api/luke-jarvis/board 读 `/.jarvis/board.json`（真机实测 404）。
 */
function firstSessionCwd(ctx) {
  try {
    const agents = ctx && typeof ctx.get === 'function' ? ctx.get('agents') : undefined
    const list = agents && typeof agents.list === 'function' ? agents.list() : []
    // 缺陷 b 修复（2026-11-14 实证）：原实现只看 session.header.cwd——那是**会话创建时**的目录，
    // 固定不变。当会话执行 working-directory/change 切到别的项目（如 luke-jarvis → jarvis-audit-ws），
    // header.cwd 仍是旧值 → 快照读到旧工作区（0 任务），而真任务在新工作区里跑着。
    // 修法：收集所有候选（header.cwd ∪ session.cwd ∪ agent 上可能暴露的当前目录），
    //      再按「有没有活跃任务（未结束 ticket / 非空 .agent-teams）」排序，
    //      优先返回有活的那个——这样页面能看到真正在干的事。
    const cands = []
    const push = (w) => { if (typeof w === 'string' && w.length > 0 && !cands.includes(w)) cands.push(w) }
    for (const a of Array.isArray(list) ? list : []) {
      try {
        const s = a && a.session
        push(s && s.header && s.header.cwd)          // 创建时目录（兼容）
        push(s && s.cwd)                             // 某些实现会把当前目录放这里
        push(a && a.cwd)                             // agent 级当前目录
        // 部分宿主暴露 workingDirectory 的取值器
        try { if (typeof a.workingDirectory === 'function') push(a.workingDirectory()) } catch { /* 无此能力 */ }
        try { if (typeof s.workingDirectory === 'function') push(s.workingDirectory()) } catch { /* 无此能力 */ }
      } catch { /* 单个 agent 异常跳过 */ }
    }
    if (!cands.length) return ''
    if (cands.length === 1) return cands[0]
    // 多候选：选「有活」的（缓存 3 秒，避免每次请求都扫盘）
    const ranked = rankByActivity(cands)
    return ranked[0] || cands[0]
  } catch { /* 无 agents 服务：继续降级 */ }
  return ''
}

/** 候选工作区排序：有未结束 ticket 的优先，其次 .agent-teams 非空的，再次 .jarvis 目录非空的。
 *  「有活」的判据全部是磁盘事实（不依赖模型/不依赖会话内存）。
 *  3 秒缓存：请求量高时可省掉重复扫盘，但足够新鲜。 */
const _wsRankCache = { key: '', at: 0, ranked: [] }
function rankByActivity(cands) {
  const key = cands.join('|')
  const now = Date.now()
  if (_wsRankCache.key === key && now - _wsRankCache.at < 3000) return _wsRankCache.ranked
  // 模块级作用域：自己取 fs/path（apply 内那两个在同名变量上，此处不可见）
  let fsMod = null, pathMod = null
  try { fsMod = _require('node:fs'); pathMod = _require('node:path') } catch { /* 取不到就按原序 */ }
  const score = (dir) => {
    if (!fsMod || !pathMod) return 0
    let s = 0
    try {
      // ① 未结束 ticket 数（最强信号：说明真在派活）
      const tdir = pathMod.join(dir, '.jarvis', 'tickets')
      for (const n of fsMod.readdirSync(tdir)) {
        if (!/^ticket-.*\.json$/.test(n)) continue
        try {
          const t = JSON.parse(fsMod.readFileSync(pathMod.join(tdir, n), 'utf8'))
          if (t && !t.ended) s += 100
        } catch { /* 坏文件跳过 */ }
      }
    } catch { /* 无 tickets */ }
    try {
      // ② .agent-teams 条目数（有团队说明建队了）
      s += fsMod.readdirSync(pathMod.join(dir, '.agent-teams')).length * 10
    } catch { /* 无 .agent-teams */ }
    try {
      // ③ .jarvis 内容（有状态根说明用过）
      s += fsMod.readdirSync(pathMod.join(dir, '.jarvis')).length
    } catch { /* 无 .jarvis */ }
    return s
  }
  const ranked = cands
    .map((d, i) => ({ d, i, s: score(d) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)   // 同分保持原序（header.cwd 在前）
    .map((x) => x.d)
  _wsRankCache.key = key
  _wsRankCache.at = now
  _wsRankCache.ranked = ranked
  return ranked
}

/** 读请求体（限 256KB，超时 10s）：语音配置/TTS 都走它，统一错误。 */
function readJsonBody(req, limit = 256 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    const timer = setTimeout(() => reject(new Error('读取请求体超时')), 10000)
    try { timer.unref?.() } catch {}
    req.on('data', (c) => {
      size += c.length
      if (size > limit) { clearTimeout(timer); reject(new Error('请求体过大')); try { req.destroy() } catch {} ; return }
      chunks.push(c)
    })
    req.on('end', () => {
      clearTimeout(timer)
      const raw = Buffer.concat(chunks).toString('utf8').trim()
      if (!raw) return resolve(null)
      try { resolve(JSON.parse(raw)) } catch (e) { reject(new Error('JSON 解析失败: ' + e.message)) }
    })
    req.on('error', (e) => { clearTimeout(timer); reject(e) })
  })
}

/** 跨站写校验（0.15 审计修复，模块级：relay 与 /api/jarvis 都要用，避免 TDZ）。
 *  浏览器跨站请求必带 Origin/Referer → host 必须等于请求 Host；无 Origin（curl/同源 document）= 放行。 */
export function sameOriginOk(req) {
  try {
    const headers = (req && req.headers) || {}
    const host = String(headers.host || '').toLowerCase()
    const origin = String(headers.origin || headers.referer || '')
    if (!origin) return true
    const u = new URL(origin)
    return u.host.toLowerCase() === host
  } catch { return false }
}

/** `?workspace=` 白名单（P0 安全修复）：只接受「存在、是目录、且含 .jarvis/ 或 .agent-teams/」的路径。
 *  为什么不能只判绝对路径：任意网页/任意 curl 传 `?workspace=/etc` 就能让读接口把任意目录内容吐出来
 *  （越权读取）。白名单外的值一律忽略（回退到 live 会话 cwd），绝不返回任意绝对路径目录的内容。 */
export function safeWorkspaceArg(raw) {
  const v = String(raw || '').trim()
  if (!v) return ''
  if (!(v.startsWith('/') || /^[A-Za-z]:[\\/]/.test(v))) return ''
  try {
    const fs = _require('node:fs')
    const path = _require('node:path')
    if (!fs.statSync(v).isDirectory()) return ''
    const hasJarvis = fs.existsSync(path.join(v, '.jarvis'))
    const hasTeams = fs.existsSync(path.join(v, '.agent-teams'))
    return hasJarvis || hasTeams ? v : ''
  } catch { return '' }
}

/** 常量时间字符串比较（防 token 逐字节时序侧信道；长度不同直接 false）。 */
function tokenEquals(got, expected) {
  const a = String(got || '')
  const b = String(expected || '')
  if (a.length !== b.length || a.length === 0) return false
  let diff = 0
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

/** 注册 /api/* 数据接口：统一挂可选 token 闸（P0 安全）。
 *  静态页面路由（/jarvis-ui、/jarvis-wings、页面 HTML）不走这里——否则用户打不开页面。 */
export function registerApiRoute(webSvc, ctx, def) {
  const path = String((def && def.path) || '')
  const handler = def && def.handler
  return ctx.effect(() =>
    webSvc.register({
      ...def,
      handler: (req, res) => {
        if (isApiPath(path) && apiTokenDenied(req, res)) return undefined
        return handler(req, res)
      },
    }),
  )
}

/** 可选 API token 闸（P0 安全）：token 为空 → 放行（默认关闭，不破坏 curl）；非空 → 校验
 *  `x-jarvis-token` 头或 `authorization: Bearer <token>`，不匹配直接 401 + JSON。
 *  只作用于 /api/* 数据接口；静态页面路由（/jarvis-ui、/jarvis-wings、页面 HTML）不拦，
 *  否则用户打不开页面。返回 true 表示已拒绝（响应已写出）。 */
export function apiTokenDenied(req, res, cfg = PLUGIN_CONFIG) {
  const expected = String(readConfigValue(cfg && cfg.apiToken) || '').trim()
  if (!expected) return false
  const headers = (req && req.headers) || {}
  const direct = String(headers['x-jarvis-token'] || '').trim()
  const m = /^Bearer\s+(.+)$/i.exec(String(headers.authorization || ''))
  const got = direct || (m ? String(m[1]).trim() : '')
  if (got && tokenEquals(got, expected)) return false
  try {
    res.writeHead(401, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    })
    res.end(JSON.stringify({ ok: false, error: 'unauthorized', hint: '请求头需带 x-jarvis-token（或 authorization: Bearer <token>）' }))
  } catch { /* 响应写不出：仍按拒绝处理 */ }
  return true
}

/** 数据接口路径判定：这三个前缀的接口受 token 闸管控（读+写）；静态页面/资源不受管控。 */
export const API_ROUTE_PREFIXES = Object.freeze(['/api/jarvis/', '/api/luke-jarvis/', '/api/pixoffice/'])

export function isApiPath(p) {
  const s = String(p || '')
  return API_ROUTE_PREFIXES.some((x) => s.startsWith(x))
}

function requestWorkspace(ctx, req) {
  try {
    const m = String((req && req.url) || '').match(/[?&]workspace=([^&]+)/)
    if (m) {
      const v = decodeURIComponent(m[1])
      // 白名单：只认真实存在且含 .jarvis/ 或 .agent-teams/ 的目录；其它值忽略（回退 live 会话）
      const safe = safeWorkspaceArg(v)
      if (safe) return safe
    }
  } catch { /* 非法 query：忽略 */ }

  // ── 会话优先：前端带上 ?session= 时，就用**那个会话**的工作区 ──
  // 用户实测（2026-11-18）：打开增强 UI 看到的信息不是当前会话的内容。
  // 根因就是下面 firstSessionCwd 会遍历所有会话、按「谁有活」排序取第一个——
  // 你正在看 A 会话，它可能给你 B 项目的数据。
  // 有显式 session 时以它为准；该会话的 cwd 不存在/不合法时才回退。
  try {
    const sid = String((req && req.url) || '').match(/[?&]session=([^&]+)/)
    if (sid && sid[1]) {
      const wanted = decodeURIComponent(sid[1])
      const cwd = cwdOfSession(ctx, wanted)
      if (cwd) {
        // 会话 cwd 直接可信（它就是该会话正在跑的项目）；仍做一次安全校验，
        // 但不像 ?workspace= 那样要求必须有 .jarvis——会话可能还没建队。
        const safe = safeWorkspaceArg(cwd)
        if (safe) return safe
        // 没 .jarvis 也允许：至少让页面显示「这个会话在哪个工作区、还没开工」
        return cwd
      }
    }
  } catch { /* 忽略 */ }

  // HTTP 路由的工作区：只信本服务的 live 会话（或显式 ?workspace=/?session=）。
  // 不吃"最近一次工具 exec"：那是别的会话/别的时间点的事实，会把读接口带到别的项目。
  const live = firstSessionCwd(ctx)
  // live 会话存在但工作区是空壳（没有 .jarvis / .agent-teams）——常见于：
  // 用户新开了个空会话试水、或上次的临时目录。此时优先给 live 是对的（用户眼前
  // 就是这个目录），但若磁盘上另有真正有活的会话，给空壳会让页面整个空白
  // （用户实测："页面空白/详情页是空的"）。所以：live 空壳时尝试磁盘兜底，
  // 磁盘兜底也没有目标才回到 live。live 有实际内容则永远优先。
  if (live && !isBareWorkspace(live)) return live
  const disk = lastActiveSessionCwd()
  if (disk && disk !== live && !isBareWorkspace(disk)) return disk
  if (live) return live
  // 磁盘兜底（用户实测 2026-11-19）：web 服务重启后 agents.list() 为空，
  // 前端拿不到 workspace → 页面只剩空卡片，看起来像「详情页是空的」。
  // 这里退一步信磁盘：取最近有活动的 DSH 会话工作区（只读会话头，不读全文）。
  if (disk) return disk
  // 不吃 apply 期缓存：它是 process.cwd()（systemd 下 '/'、测试里是插件仓库），拿它拼出的 .jarvis 必错。
  // 宁可明确说「没解析到工作区」，也不给一个看起来能用、实际读到空/别处的路径。
  return ''
}

/** 工作区是不是「空壳」：有目录但没有 jarvis 状态根（.jarvis / .agent-teams）。
 *  空壳工作区的页面必然是空白，不该拿它顶替真正有活的目录。
 *  读不到（权限/不存在）一律按"空壳"处理——宁可回退，也不要给页面喂空数据。 */
function isBareWorkspace(dir) {
  try {
    const fsMod = _require('node:fs')
    const pathMod = _require('node:path')
    const d = String(dir || '')
    if (!d || !fsMod.existsSync(d)) return true
    return !fsMod.existsSync(pathMod.join(d, '.jarvis')) && !fsMod.existsSync(pathMod.join(d, '.agent-teams'))
  } catch { return true }
}

/** 磁盘兜底：DSH 会话目录按 cwd 编码命名（--opt-work-luke-jarvis--）。
 *  没有 live 会话时，用「最近写入的转录」推断工作区——这是重启后唯一可信的线索。
 *  只 stat 会话文件，不解压全文；15 秒缓存（重启后大概率是同一个答案）。
 *
 *  ⚠️ 新鲜度门槛（为什么要有）：避免把几个月前废弃的目录当成「当前工作区」。
 *    放宽到 7 天——用户重启服务后，即使今天还没开新会话也该看到手头的活；
 *    测试隔离另由「只认宿主进程」判据保证，不靠这道门槛。 */
const _diskWsCache = { at: 0, cwd: '' }
const DISK_WS_RECENT_MS = 7 * 24 * 60 * 60 * 1000   // 7 天内有活动才算「当前」
function lastActiveSessionCwd() {
  const now = Date.now()
  if (_diskWsCache.at && now - _diskWsCache.at < 15000) return _diskWsCache.cwd
  let out = ''
  try {
    const fsMod = _require('node:fs')
    const pathMod = _require('node:path')
    const osMod = _require('node:os')
    // 只在「真宿主进程」里做磁盘兜底：宿主的 argv[1] basename 恰好是 `dsh`
    // （`node .../bin/dsh web ...`）。测试进程 argv[1] 是被测文件（plugin.test.js），
    // 两者不会混淆——测试断言的是路由语义，不该被本机真实会话目录干扰。
    const argv1 = String((process.argv && process.argv[1]) || '')
    const base = argv1.replace(/\\/g, '/').split('/').pop() || ''
    const inHost = base === 'dsh'
    if (!inHost) { _diskWsCache.at = now; _diskWsCache.cwd = ''; return '' }
    // 允许显式关闭（特殊部署）：JARVIS_DISK_WS=0
    if (String(process.env.JARVIS_DISK_WS || '') === '0') { _diskWsCache.at = now; _diskWsCache.cwd = ''; return '' }
    const sroot = pathMod.join(String(process.env.HOME || osMod.homedir() || '/root'), '.dsh', 'sessions')
    if (!fsMod.existsSync(sroot)) return ''
    // 收集所有会话转录的 mtime，按新到旧；跳过测试/临时目录。
    const cands = []
    for (const d of fsMod.readdirSync(sroot)) {
      if (!d.startsWith('--') || !d.endsWith('--')) continue
      const enc = d.slice(2, -2)                       // opt-work-luke-jarvis → 只是编码，不是路径
      // 反解不可靠（路径本身含横线）。真实路径从会话头 cwd 读——那才是权威值。
      let best = 0
      try {
        for (const n of fsMod.readdirSync(pathMod.join(sroot, d))) {
          try { best = Math.max(best, fsMod.statSync(pathMod.join(sroot, d, n, 'session.v4.jsonl.zstd')).mtimeMs) } catch { /* 无转录 */ }
        }
      } catch { /* 目录读不了 */ }
      if (best && now - best <= DISK_WS_RECENT_MS) cands.push({ enc, best })
    }
    if (!cands.length) { _diskWsCache.at = now; _diskWsCache.cwd = ''; return '' }
    cands.sort((a, b) => b.best - a.best)
    // 取最近 5 个候选，读会话头拿真实 cwd（zstdcat 首行即可，成本 ~1ms）
    const cp = _require('node:child_process')
    for (const c of cands.slice(0, 5)) {
      let first = ''
      try {
        const all = fsMod.readdirSync(pathMod.join(sroot, '--' + c.enc + '--'))
        // 主会话优先（它的 cwd 才是老板看的地方）；但只剩子会话时也得用——
        // 老项目常常主会话删了、子会话转录还在（实测 jarvis 审计工作区就是这样）。
        const mains = all.filter((n) => /^session-/.test(n))
        const rest = all.filter((n) => !/^session-/.test(n))
        const names = mains.length ? mains : rest
        if (!names.length) continue
        const f = pathMod.join(sroot, '--' + c.enc + '--', names[0], 'session.v4.jsonl.zstd')
        if (!fsMod.existsSync(f)) continue
        first = cp.execSync(`zstdcat "${f}" | head -n 1`, { encoding: 'utf8', timeout: 3000, maxBuffer: 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] })
      } catch { continue }
      try {
        const head = JSON.parse(first.trim())
        const cwd = String(head && head.cwd || '')
        // 只认「存在、且含 .jarvis 或 .agent-teams」的目录——和 safeWorkspaceArg 同一把尺子
        if (cwd && fsMod.existsSync(cwd) && fsMod.statSync(cwd).isDirectory()
            && (fsMod.existsSync(pathMod.join(cwd, '.jarvis')) || fsMod.existsSync(pathMod.join(cwd, '.agent-teams')))) {
          out = cwd
          break
        }
      } catch { /* 头坏了看下一个 */ }
    }
  } catch { /* 磁盘兜底失败→返回空 */ }
  _diskWsCache.at = now
  _diskWsCache.cwd = out
  return out
}

/** 按会话 id 找它当前的工作目录（header.cwd ∪ session.cwd ∪ agent.cwd，取第一个非空）。 */
function cwdOfSession(ctx, sessionId) {
  try {
    const agents = ctx && typeof ctx.get === 'function' ? ctx.get('agents') : undefined
    const list = agents && typeof agents.list === 'function' ? agents.list() : []
    const wanted = String(sessionId || '')
    if (!wanted) return ''
    // 会话 id 在宿主里是 `session-<uuid>` 形式，而前端（以及地址栏 ?session=）
    // 有时传的是裸 uuid（去掉前缀）。两种都认，否则匹配不上 → 静默回退到「谁有活」。
    const bare = wanted.replace(/^session-/, '')
    const withPrefix = /^session-/.test(wanted) ? wanted : ('session-' + wanted)
    const matchId = (id) => {
      const s = String(id || '')
      return s === wanted || s === bare || s === withPrefix
    }
    for (const a of Array.isArray(list) ? list : []) {
      try {
        const s = a && a.session
        if (!matchId(s && s.id)) continue
        const c1 = s && s.header && s.header.cwd
        const c2 = s && s.cwd
        const c3 = a && a.cwd
        for (const c of [c1, c2, c3]) {
          if (typeof c === 'string' && c.length > 0) return c
        }
      } catch { /* 单个异常跳过 */ }
    }
  } catch { /* 无 agents 服务 */ }
  return ''
}

export const name = 'luke-jarvis'

export function apply(ctx, config) {
    setRuntimeContext(ctx)
    // v0.15.18 根治：插件升级后自动同步 ~/.dsh/skills/jarvis/SKILL.md。
    // 实测该文件停在 10-23 的旧版（31 处 agent_teams_ 引导），而 agent_teams 工具
    // 已在 v0.15.7 移除 → 模型被教着调不存在的工具 → "unknown tool" 死循环。
    // 为什么不靠 `npx luke-jarvis setup`：它遇到已存在文件会 skip（且升级后没人跑它）。
    try {
      const fsx = _require('node:fs')
      const pathx = _require('node:path')
      const osx = _require('node:os')
      const pkgRoot = pathx.resolve(pathx.dirname(new URL(import.meta.url).pathname), '..', '..')
      const dshHome = String(process.env.DSH_HOME || pathx.join(osx.homedir(), '.dsh'))
      // v0.15.21：原先只同步 jarvis skill，~/.dsh/skills/ponder 整目录从不更新（实测停在旧副本，
      // ponder 十阶段契约/键名要求改了也不生效 → 成员按旧契约产出 → 判定器误判）。
      // 改为「逐文件内容比对 + 目录递归同步」：单文件技能 + 多文件技能目录都覆盖。
      const syncOne = (srcFile, destFile) => {
        try {
          if (!fsx.existsSync(srcFile)) return
          let need = true
          try {
            const a = fsx.readFileSync(srcFile, 'utf8')
            const b = fsx.existsSync(destFile) ? fsx.readFileSync(destFile, 'utf8') : ''
            need = a !== b
          } catch { need = true }
          if (!need) return
          fsx.mkdirSync(pathx.dirname(destFile), { recursive: true })
          if (fsx.existsSync(destFile)) { try { fsx.copyFileSync(destFile, destFile + '.bak-skill-sync') } catch { /* ignore */ } }
          fsx.copyFileSync(srcFile, destFile)
        } catch (e) { console.warn('[jarvis] skill 同步单文件失败（不阻断）：' + String((e && e.message) || e)) }
      }
      // 递归把一个技能目录里的每个文件同步到 dest（保留相对结构）
      const syncDir = (srcDir, destDir, relBase) => {
        try {
          for (const ent of fsx.readdirSync(srcDir, { withFileTypes: true })) {
            const sp = pathx.join(srcDir, ent.name)
            const dp = pathx.join(destDir, ent.name)
            if (ent.isDirectory()) syncDir(sp, dp, relBase)
            else syncOne(sp, dp)
          }
        } catch (e) { console.warn('[jarvis] skill 同步目录失败（不阻断）：' + String((e && e.message) || e)) }
      }
      // ① jarvis 单文件
      const jarvisSrc = pathx.join(pkgRoot, 'skills', 'jarvis.md')
      const jarvisDest = pathx.join(dshHome, 'skills', 'jarvis', 'SKILL.md')
      syncOne(jarvisSrc, jarvisDest)
      // ② ponder 整目录（v0.15.28 解耦）：jarvis 只定义契约，**强制依赖外部 ponder** 实现。
      //   · 外部 ~/.dsh/skills/ponder 已存在 → 只校验契约（stages≥9 + step-guard.cjs），**不覆盖**
      //     （尊重外部安装/升级；覆盖会让用户升级的 ponder 被 jarvis 包内旧版顶掉）。
      //   · 外部不存在 → 从包内 bootstrap 一次（仅首次安装兜底，拷贝后即视为"外部"）。
      //   · 契约不匹配 → 记警告（不阻断插件加载；ponder_check/think 会据此明确报错）。
      // v0.16.0：jarvis 不再自带 ponder 副本（内嵌已删）。思考器 = 外部 provider（~/.dsh/skills/ponder）。
      //   不再从包内 bootstrap——外部没装就明确提示，由用户/CEO 安装（将来可换成插件 provider）。
      // v0.16.3：ponder 已适配为 DSH 插件（ponder-skill）。provider 由 runtime 统一解析：
      //   插件形态（<profile>/node_modules/ponder-skill/skills/ponder：SKILL.md + scripts/step-guard.js）
      //   或旧 skill 形态（~/.dsh/skills/ponder：stages/*.json + scripts/step-guard.cjs）。
      //   jarvis 只校验契约、不改写（尊重外部安装/升级）。
      try {
        const ponderResolved = resolvePonderDir(pkgRoot)
        // 根层挂载自检：成员会话拿到 ponder_* 的前提是 profile 的 cordis.patch.yml 里有
        // `- id: ponder-core / name: ponder-skill`（根层 insert 会作用于所有预设会话，
        // 与 jarvis_* 同理）。包已装但根层没挂 = 插件在但不注册工具 → 成员只能走 bash 降级。
        try {
          if (ponderResolved && ponderResolved.provider === 'plugin') {
            // 根层是否挂了 ponder-skill —— 判"合成结果"，不能只看 profile 自己的 patch：
            //   · 主路径：profile package.json 的 dsh.profile.bundles 含 ponder-skill（该 bundle 自带
            //     cordis.patch.yml 里的 `- insert: [- id: ponder-core, name: ponder-skill]`）；
            //   · 手工部署：profile 自己的 cordis.patch.yml 里有带 name: ponder-skill 的 insert 行。
            // 注意 profile patch 里 `- id: ponder-core`（无 name）只是修改 bundle 条目字段，不算挂载。
            let mounted = false
            const pkgPath = pathx.join(dshHome, 'profiles', 'web', 'package.json')
            try {
              const pkg = JSON.parse(fsx.readFileSync(pkgPath, 'utf8'))
              const bundles = (((pkg || {}).dsh || {}).profile || {}).bundles
              mounted = Array.isArray(bundles) && bundles.includes('ponder-skill')
            } catch { /* 无 package.json */ }
            if (!mounted) {
              const patchPath = pathx.join(dshHome, 'profiles', 'web', 'cordis.patch.yml')
              const patchText = fsx.existsSync(patchPath) ? fsx.readFileSync(patchPath, 'utf8') : ''
              mounted = /-\s*id:\s*ponder-core\s*\n\s*name:\s*['"]?ponder-skill/.test(patchText)
            }
            if (!mounted) {
              console.warn('[jarvis] ponder-skill 已安装但根层未挂载——成员会话将看不到 ponder_* 工具；'
                + '请把 ponder-skill 加入 profile 的 dsh.profile.bundles（或在该 profile 的 cordis.patch.yml 里加 '
                + '- insert: [{ id: ponder-core, name: ponder-skill }]）')
            }
          }
        } catch { /* 自检失败不阻断 */ }
        if (!ponderResolved) {
          console.warn('[jarvis] 未检测到可用思考器（既无 ponder-skill 插件，也无 ~/.dsh/skills/ponder）——增强思考节点将无法真跑 ponder；请安装 ponder 插件或 ponder skill')
        } else {
          const contract = ponderContractOk(ponderResolved.dir)
          if (!contract.ok) {
            console.warn('[jarvis] 思考器契约不匹配（provider=' + contract.provider + ', dir=' + ponderResolved.dir + '）：' + (contract.reason || '未知原因') + '——ponder_check 会报错；请升级 ponder')
          }
        }
      } catch { /* 自检失败不阻断 */ }
    } catch { /* skill 同步失败绝不能阻断插件加载 */ }
    // v0.16.4：岗位预设持久化恢复——register 是进程内存 Map，dsh-web 重启即丢。
    // 持久化在 <dshHome>/profiles/<name>/jarvis-role-presets.json；启动时重注册（幂等）。
    // agentPresets 可能晚于本插件就绪 → 懒注入，拿到服务再恢复；失败只告警不阻断。
    try {
      const profileName = String(process.env.DSH_PROFILE || 'web').trim() || 'web'
      const _osH = _require('node:os')
      const _pathH = _require('node:path')
      const dshHomeForRoles = String(process.env.DSH_HOME || _pathH.join(_osH.homedir(), '.dsh'))
      const storePath = rolePresetsStorePath(dshHomeForRoles, profileName)
      const restore = (svc) => {
        try {
          restoreRolePresets(svc, storePath).then((r) => {
            if (r.restored.length) console.info('[jarvis] 已恢复岗位预设 ' + r.restored.length + ' 个: ' + r.restored.join(', '))
            if (r.failed.length) console.warn('[jarvis] 岗位预设恢复失败 ' + r.failed.length + ' 个: ' + r.failed.map((f) => f.id + '(' + f.reason + ')').join(', '))
          }).catch(() => { /* 恢复失败不阻断 */ })
        } catch { /* 单个失败忽略 */ }
      }
      if (ctx && typeof ctx.inject === 'function') {
        ctx.inject(['agentPresets'], (child) => {
          try { child.effect(() => { restore(child.get('agentPresets')); }) } catch { /* 忽略 */ }
        })
      } else {
        restore(ctx && typeof ctx.get === 'function' ? ctx.get('agentPresets') : undefined)
      }
    } catch { /* 恢复失败不阻断插件加载 */ }
    // 设置面板配置落定（volatile 字段是 { get() } 引用：绑定实时 getter，面板保存即生效；
    // 测试/旧运行时的裸值走同一桥，非法值忽略，与旧语义一致）
    try {
      const c = config || {}
      bindPluginConfig(PLUGIN_CONFIG, c)
      // apiToken（P0 安全）：liveconfig 的 DEFAULTS/VALIDATORS 没收录本字段（不在本次改动范围），
      // 这里就地桥接：volatile ref → 实时 getter（面板保存即生效）；裸值 → 直接落值（测试/旧运行时）。
      try {
        const tok = c.apiToken
        if (tok && typeof tok === 'object' && typeof tok.get === 'function') {
          Object.defineProperty(PLUGIN_CONFIG, 'apiToken', {
            configurable: true,
            enumerable: true,
            get() {
              const v = readConfigValue(tok)
              return typeof v === 'string' ? v.trim() : ''
            },
          })
        } else {
          Object.defineProperty(PLUGIN_CONFIG, 'apiToken', {
            configurable: true,
            enumerable: true,
            writable: true,
            value: typeof tok === 'string' ? tok.trim() : '',
          })
        }
      } catch { /* 绑定失败：token 闸按默认关闭（与旧行为一致） */ }
      setSelfEvolutionConfig({ ...(readConfigValue(c.selfEvolution) || {}), workspaceMode: readConfigValue(c.workspaceMode) })
      bindSelfEvolutionLive(c)
    } catch { /* 配置异常不阻断启动 */ }
    resolveWorkspace(ctx) // 预热：apply 时即解析用户工作区（首个工具调用即用对路径）

    // ── T11：PixOffice relay 路由（方案B）──
    // 上游页面用 EventSource(<relayUrl>/api/pixoffice/events) 拉单帧 JSON 快照，再发 messages/reply 命令。
    // 我们这里只做「投影 + 下发」，不实现上游的业务逻辑；命令校验按白名单（越界明确拒绝，不静默吞）。
    try {
      const webSvcRelay = (ctx && ctx.webServer) || (typeof ctx.get === 'function' ? ctx.get('webServer') : undefined)
      if (webSvcRelay && typeof webSvcRelay.register === 'function') {
        const relayPath = _require('node:path') // apply 作用域里没有模块级 path（relay 路由里要用 basename）
        const relayDir = (req) => {
          try {
            const q = String((req && req.url) || '')
            const m = q.match(/[?&]workspace=([^&]+)/)
            if (m) {
              const v = decodeURIComponent(m[1])
              // 上游页面把 workspace 当**布尔开关**发（?workspace=1，见 bundle 的 connect({workspace:true})）；
              // 只有「存在且含 .jarvis/ 或 .agent-teams/」的目录才当工作区
              // （否则会把 workspace.id 派生成 jarvis-1，更严重的是能借它读到任意目录）。
              const safe = safeWorkspaceArg(v)
              if (safe) return safe
            }
            // v0.15.11 根治：bundle 硬编码 workspace:true → relay 收到的是 '1'，
            // 但真实工作区在 **Referer** 里（Wings UI 给场景 iframe 拼的 ?workspace=<路径>）。
            // 不解析它的话，relay 只能退回 defaultWorkspace（常见为空工作区）→ 画面空白。
            try {
              const ref = String((req && req.headers && (req.headers.referer || req.headers.referrer)) || '')
              if (ref) {
                const rm = ref.match(/[?&]workspace=([^&#]+)/)
                if (rm) {
                  const rv = safeWorkspaceArg(decodeURIComponent(rm[1]))
                  if (rv) return rv
                }
              }
            } catch { /* referer 不可解析：继续走默认 */ }
          } catch { /* 忽略 */ }
          if (PLUGIN_CONFIG.defaultWorkspace) {
            try { if (fsm.statSync && fsm.statSync(PLUGIN_CONFIG.defaultWorkspace).isDirectory()) return PLUGIN_CONFIG.defaultWorkspace } catch { /* 配置目录不存在则继续兜底 */ }
          }
          return resolveWorkspace(getRuntimeContext()) || process.cwd()
        }
        const relayReadState = async (req) => {
          const cwd = relayDir(req)
          let fsSvc = null
          try { fsSvc = getFsService(null) } catch { fsSvc = null }
          const state = await readCompanyState(fsSvc, cwd)
          const st = state || {}
          // ── 真实事实覆盖（v0.28·用户定调 2026-11-26）──
          // 用户原话：「团队一览里面每个人员工作画面都要对上，不要让画面是假的，
          // 活根本不是 /jarvis 的工作内容」。
          // 原数据源只有 company-state.json，而它是模型用 jarvis_company 手填的——
          // 实测某工作区 employees:0，3D 画面却照样显示有人在做需求分析。
          // 这里改成：**员工名单与在办任务一律从团队事实（.agent-teams/team.json）推导**，
          // company-state 只保留会议/招募/CEO 等场景要素（那些确实是它管的）。
          try {
            const facts = await deriveEmployeeFacts(cwd, _require('node:fs'), _require('node:path'))
            if (Array.isArray(facts) && facts.length) {
              st.employees = facts.map((f, i) => ({
                id: 'emp-' + String(i + 1),
                role: f.role,
                persona: f.name,
                // v0.35：直传真实状态（working/stalled/idle），不再把 stalled 压成 on_probation——
                // 那会让 3D 画面把"活卡着没人干"显示成"新人在试用"，同样是假的。
                status: f.status === 'working' ? 'working' : f.status === 'stalled' ? 'stalled' : 'idle',
                currentWork: f.currentWork,
                statusLine: f.statusLine || '',
                lastActivityAt: f.lastActivityAt || '',
                __source: f.source,
              }))
              // 用真实的在办任务替换 company-state 的 tasks（那些常是手填/陈旧的）
              st.tasks = facts.filter((f) => f.taskId).map((f) => ({
                id: f.taskId,
                subject: f.currentWork,
                assignee: f.role,
                status: f.status === 'working' ? 'in_progress' : f.status === 'stalled' ? 'blocked' : 'pending',
                updatedAt: f.lastActivityAt,
                __source: f.source,
              }))
            } else if (Array.isArray(st.employees) && st.employees.length) {
              // 团队事实读不到但 company-state 有员工 → 标记为"未核实"，不冒充真实
              st.employees = st.employees.map((e) => ({ ...e, __source: 'company-state(未核实)' }))
            }
          } catch { /* 推导失败 → 保留 company-state 原值，不崩 */ }
          return { cwd, state: st, seq0: Number((st && st.__seq) || 0) }
        }
        // relay 的 4 个接口一律过可选 token 闸（P0 安全）：默认关闭（token 为空放行），开启后无 token 401。
        const relayApi = (def) => ctx.effect(() =>
          webSvcRelay.register({
            ...def,
            handler: (req, res) => {
              if (apiTokenDenied(req, res)) return undefined
              return def.handler(req, res)
            },
          })
        )
        // ① SSE：/api/pixoffice/events
        relayApi({
            kind: 'exact',
            path: '/api/pixoffice/events',
            handler: async (req, res) => {
              const headers = {
                'content-type': 'text/event-stream; charset=utf-8',
                'cache-control': 'no-store',
                connection: 'keep-alive',
              }
              try {
                res.writeHead(200, headers)
                if (typeof res.flushHeaders === 'function') res.flushHeaders()
              } catch { return }
              // seq 必须**跨连接单调**：上游页面把 offices+seq 持久化（localStorage），重连后按 seq>=local 才应用；
              // 旧实现每条连接从 1 数 → 重连后前 N 帧被上游当过期静默丢弃（画面冻结、无错误提示）。
              const relaySeqState = (globalThis.__JARVIS_RELAY_SEQ__ = globalThis.__JARVIS_RELAY_SEQ__ || new Map())
              let workspaceIdForSeq = ''
              const lastEventId = Number((req && req.headers && req.headers['last-event-id']) || 0)
              let seq = 1
              let prev = null
              let closed = false
              const write = (frame) => {
                const verdict = validatePixOfficeFrame(frame)
                if (!verdict.ok) {
                  // 校验失败必须发 error 帧（页面据此判断 INVALID_BINDING 等），不能静默丢弃
                  try { res.write(sseFrameString({ type: 'error', seq: frame.seq, code: verdict.errors[0].code, errors: verdict.errors })) } catch {}
                  return false
                }
                try {
                  // id: 让浏览器在重连时回传 Last-Event-ID（配合上面的跨连接 seq，实现断线续传）
                  res.write('id: ' + String((frame.snapshot && frame.snapshot.seq) || frame.seq || seq) + '\n')
                  res.write(sseFrameString(frame))
                  relaySeqState.set(workspaceIdForSeq, frame.seq)
                } catch { return false }
                return true
              }
              const tick = async () => {
                if (closed) return
                try {
                  const { cwd, state } = await relayReadState(req)
                  workspaceIdForSeq = 'jarvis-' + relayPath.basename(cwd)
                  const floor = Math.max(Number(relaySeqState.get(workspaceIdForSeq) || 0), lastEventId)
                  if (seq <= floor) seq = floor + 1 // 跨连接续传：从工作区已发到的 seq 之后继续
                  const frame = buildPixOfficeFrame(state, { seq, workspaceId: workspaceIdForSeq, workspaceName: 'Jarvis 数字员工公司' })
                  const decision = relaySeqDecision(prev, frame)
                  if (!prev) {
                    if (write(frame)) { prev = { seq: frame.seq, hash: frameHash(frame) }; seq += 1 }
                  } else if (decision.status === 'fresh') {
                    const distinct = frameHash(frame)
                    if (distinct !== prev.hash) {
                      if (write(frame)) { prev = { seq: frame.seq, hash: distinct }; seq += 1 }
                    } else if (Number(prev.seq) === frame.seq) {
                      // 内容没变 → 同 seq 幂等跳过（不重发，避免上游把重复帧当 409）
                      return
                    }
                  } else if (decision.status === 'conflict') {
                    try { res.write(sseFrameString({ type: 'error', seq: frame.seq, code: 'STALE_SEQ', message: decision.reason })) } catch {}
                  }
                  // 心跳（保持 EventSource 不被中间层断开）
                  try { res.write(': keep-alive\n\n') } catch {}
                } catch (e) {
                  try { res.write(sseFrameString({ type: 'error', seq, code: 'RELAY_ERROR', message: String((e && e.message) || e) })) } catch {}
                }
              }
              await tick()
              const timer = setInterval(() => { tick() }, 4000)
              const close = () => { closed = true; clearInterval(timer); try { res.end() } catch {} }
              if (req && typeof req.on === 'function') req.on('close', close)
              if (typeof res.on === 'function') res.on('close', close)
            },
          })
        // ② 页面 → relay 的命令：/api/pixoffice/messages（白名单校验）
        relayApi({
            kind: 'exact',
            path: '/api/pixoffice/messages',
            handler: async (req, res) => {
              const send = (status, body) => {
                try { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)) } catch {}
              }
              if (!sameOriginOk(req)) return send(403, { ok: false, error: 'cross-origin-denied' })
              if (!req || req.method !== 'POST') return send(405, { ok: false, error: 'method-not-allowed' })
              let body = null
              try {
                const chunks = []
                if (typeof req.on === 'function') {
                  await new Promise((resolve) => {
                    req.on('data', (c) => chunks.push(c))
                    req.on('end', resolve)
                    req.on('error', resolve)
                  })
                } else if (typeof req.text === 'function') {
                  chunks.push(await req.text())
                }
                const raw = chunks.map((c) => (Buffer.isBuffer(c) ? c.toString('utf8') : String(c))).join('')
                body = raw ? JSON.parse(raw) : null
              } catch { body = null }
              const verdict = validatePixOfficeCommand(body)
              if (!verdict.ok) return send(400, verdict)
              return send(200, { ok: true, accepted: verdict.command, at: new Date().toISOString() })
            },
          })
        // ③ UI 状态：/api/pixoffice/ui
        relayApi({
            kind: 'exact',
            path: '/api/pixoffice/ui',
            handler: async (req, res) => {
              const send = (status, body) => {
                try { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)) } catch {}
              }
              try {
                const { cwd, state } = await relayReadState(req)
                return send(200, { ok: true, workspace: { id: 'jarvis-' + relayPath.basename(cwd), name: 'Jarvis 数字员工公司' }, phase: String((state && state.phase) || ''), employees: Array.isArray(state && state.employees) ? state.employees.length : 0 })
              } catch (e) {
                return send(500, { ok: false, error: String((e && e.message) || e) })
              }
            },
          })
        // ④ 回执：/api/pixoffice/reply（上游发送后等回执，缺了会重试）
        relayApi({
            kind: 'exact',
            path: '/api/pixoffice/reply',
            handler: async (req, res) => {
              const send = (status, body) => {
                try { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)) } catch {}
              }
              if (!sameOriginOk(req)) return send(403, { ok: false, error: 'cross-origin-denied' })
              if (!req || req.method !== 'POST') return send(405, { ok: false, error: 'method-not-allowed' })
              return send(200, { ok: true, at: new Date().toISOString() })
            },
          })
      }
    } catch { /* webServer 不可用：relay 降级（页面会显示连接失败） */ }

    // ── webServer route：client 静态 bundle 读取黑板（host.call 仅 dynamic 沙箱可用，静态走 HTTP）──
    try {
      const webSvc = (ctx && ctx.webServer) || (typeof ctx.get === 'function' ? ctx.get('webServer') : undefined)
      if (webSvc && typeof webSvc.register === 'function') {
        registerApiRoute(webSvc, ctx, {
            kind: 'exact',
            path: '/api/luke-jarvis/board',
            handler: async (req, res) => {
              const send = (status, body) => {
                try { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)) } catch {}
              }
              if (!req || req.method !== 'GET') return send(405, { items: [], error: 'method-not-allowed' })
              try {
                const cwd = requestWorkspace(ctx, req)
                if (!cwd) return send(200, { items: [], active: false, reason: 'no workspace（未从会话解析到工作区，可加 ?workspace=<路径>）' })
                const boardPath = cwd + '/.jarvis/board.json'
                let fsSvc = null
                try { fsSvc = ctx.get('fs') } catch { fsSvc = null }
                if (!fsSvc || typeof fsSvc.readText !== 'function') return send(200, { items: [], error: 'fs 不可用' })
                const target = await fsSvc.resolve(boardPath)
                if (!target) return send(200, { items: [], active: false, reason: 'no .jarvis' })
                const text = await fsSvc.readText(target)
                if (!text) return send(200, { items: [], active: false, reason: 'empty board' })
                let data = null
                try { data = JSON.parse(text) } catch { data = null }
                if (!data || !Array.isArray(data.items)) return send(200, { items: [], active: true, reason: 'bad json' })
                return send(200, {
                  items: data.items.map((it) => ({
                    id: String(it.id || ''),
                    role: String(it.role || ''),
                    type: String(it.type || '问题'),
                    content: String(it.content || '').slice(0, 200),
                    status: String(it.status || 'open'),
                    essenceChecked: Boolean(it.essenceChecked),
                  })),
                  active: true,
                })
              } catch (e) {
                return send(200, { items: [], error: String(e && e.message ? e.message : e) })
              }
            }
          })
      }
    } catch {}

    // ── 像素办公室（PixOffice）一体托管：静态页 + 业务快照接口 ──────────────────
    // 数据流：jarvis_company 写 .jarvis/company-state.json → 本进程读文件 → 投影成
    // PixOffice 快照 → 前端页面（SSE/POST 同源）→ 人物/任务/白板动起来。
    try {
      const webSvc2 = (ctx && ctx.webServer) || (typeof ctx.get === 'function' ? ctx.get('webServer') : undefined)
      if (webSvc2 && typeof webSvc2.register === 'function') {
        const path = _require('node:path')
        const fsm = _require('node:fs')
        const officeRoot = path.join(path.dirname(fileURLToPath(new URL(import.meta.url))), '../../office')
        const webuiRoot = path.join(path.dirname(fileURLToPath(new URL(import.meta.url))), '../../webui')
        const MIME = {
          '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
          '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
          '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
          '.svg': 'image/svg+xml', '.gif': 'image/gif', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
          '.map': 'application/json; charset=utf-8',
        }
        // 0.9) UI 契约 v1（给后期增强 UI 的唯一数据入口，只读聚合、带 schema 版本）：
        //      GET /api/jarvis/state   → 全量快照 { ok, schema, snapshot }
        //      GET /api/jarvis/summary → 轻量摘要（列表/头图轮询用）
        //      GET /api/jarvis/capabilities → 能力清单（工具数/版本/面板 id/阶段定义）
        //      UI 只依赖这三个契约 + 工具调用（命令），不依赖 .jarvis 内部文件布局。
        const pluginMeta = (() => {
          try {
            // 插件自身 package.json（src/host → ../../package.json）；装成 bundle 后布局相同
            const here = path.dirname(fileURLToPath(new URL(import.meta.url)))
            const pkg = JSON.parse(fsm.readFileSync(path.join(here, '../../package.json'), 'utf8'))
            return { version: String(pkg.version || ''), tools: TOOLS.length }
          } catch {
            return { version: '', tools: TOOLS.length }
          }
        })()
        // 写接口跨站防护：带 Origin 且与 Host 不同源的请求一律拒绝，
        // 防止任意网页借 CORS:* 调本机工具执行或改写语音配置（CSRF）。
        const crossSiteWrite = (req) => {
          const origin = String((req && req.headers && req.headers.origin) || '')
          if (!origin) return false
          try {
            return new URL(origin).host !== String((req && req.headers && req.headers.host) || '')
          } catch { return true }
        }
        // 设置面板语音默认值：voice.json 显式保存的值优先，未保存字段用 Config.voice 兜底。
        // 用 readVoiceConfigRaw（不注入内置默认）才能区分「用户显式保存 browser」和「从未保存」。
        // 语音多供应商：voice.json 是事实源；Config.voice 只在 voice.json 为空时兜底。
        const effectiveVoiceState = (raw) => {
          const d = PLUGIN_CONFIG.voice && typeof PLUGIN_CONFIG.voice === 'object' ? PLUGIN_CONFIG.voice : {}
          const s = normalizeVoiceState(raw)
          const providers = (s.providers && s.providers.length) ? s.providers : normalizeVoiceState(d).providers
          const active = s.active || normalizeVoiceState(d).active || ''
          return { active, providers }
        }
        const effectiveVoiceConfig = (raw) => resolveActiveVoice(effectiveVoiceState(raw))
        const sendJson = (res, status, body) => {
          try {
            res.writeHead(status, {
              'content-type': 'application/json; charset=utf-8',
              'cache-control': 'no-store',
            })
            res.end(JSON.stringify(body))
          } catch {}
        }
        // 所有 /api/* 数据接口统一走 token 闸（默认关闭）；静态页面路由不受影响。
        const apiRoute = (def) => registerApiRoute(webSvc2, ctx, def)
        // jarvis 数据接口（任务/黑板/记忆/卡片/事件）不回通配 CORS：
        // 本页与接口同源，不需要；放任 `*` = 任意站点能读走你的项目内容（0.15 审计修复）。
        const sendJsonLocal = (res, status, body) => {
          try {
            res.writeHead(status, {
              'content-type': 'application/json; charset=utf-8',
              'cache-control': 'no-store',
            })
            res.end(JSON.stringify(body))
          } catch {}
        }
        apiRoute({
            kind: 'exact',
            path: '/api/jarvis/state',
            handler: async (req, res) => {
              try {
                const cwd = requestWorkspace(ctx, req)
                if (!cwd) return sendJsonLocal(res, 200, { ok: true, active: false, schema: SNAPSHOT_SCHEMA, reason: 'no workspace' })
                try { maybeAutoGc(cwd) } catch { /* 自动 GC 失败不影响快照 */ }
                return sendJsonLocal(res, 200, { ok: true, schema: SNAPSHOT_SCHEMA, demo: false, snapshot: buildSnapshot(cwd, pluginMeta) })
              } catch (e) {
                return sendJsonLocal(res, 200, { ok: false, schema: SNAPSHOT_SCHEMA, error: String((e && e.message) || e) })
              }
            },
          })
        apiRoute({
            kind: 'exact',
            path: '/api/jarvis/summary',
            handler: async (req, res) => {
              try {
                const cwd = requestWorkspace(ctx, req)
                if (!cwd) return sendJsonLocal(res, 200, { ok: true, active: false, schema: SNAPSHOT_SCHEMA })
                try { maybeAutoGc(cwd) } catch { /* 自动 GC 失败不影响摘要 */ }
                return sendJsonLocal(res, 200, { ok: true, schema: SNAPSHOT_SCHEMA, summary: snapshotSummary(buildSnapshot(cwd, pluginMeta)) })
              } catch (e) {
                return sendJsonLocal(res, 200, { ok: false, schema: SNAPSHOT_SCHEMA, error: String((e && e.message) || e) })
              }
            },
          })
        apiRoute({
            kind: 'exact',
            path: '/api/jarvis/capabilities',
            handler: async (req, res) => {
              return sendJsonLocal(res, 200, {
                ok: true,
                schema: SNAPSHOT_SCHEMA,
                plugin: pluginMeta,
                tools: TOOLS.map((t) => ({ name: t.name, description: String(t.description || '').slice(0, 160) })),
                panels: ['stage', 'tasks', 'board', 'meetings', 'cards', 'memory', 'company'],
              })
            },
          })

        // 0.94) 能力台：UI → 35 个 jarvis 工具的真实执行通道（走宿主 tools.execute，闸照常生效）
        //   GET  /api/jarvis/tools     → 工具清单 + 参数 schema（界面据此渲染表单）
        //   GET  /api/jarvis/sessions  → 可绑定的活动会话
        //   POST /api/jarvis/command   → {tool, args} 执行；拒绝时如实返回原因
        apiRoute({
            kind: 'exact',
            path: '/api/jarvis/tools',
            handler: async (req, res) => {
              try {
                return sendJsonLocal(res, 200, { ok: true, schema: SNAPSHOT_SCHEMA, tools: toolSpecs() })
              } catch (e) {
                return sendJsonLocal(res, 200, { ok: false, tools: [], error: String((e && e.message) || e) })
              }
            },
          })
        apiRoute({
            kind: 'exact',
            path: '/api/jarvis/sessions',
            handler: async (req, res) => {
              try {
                const agents = ctx.get('agents')
                return sendJsonLocal(res, 200, { ok: true, sessions: sessionFacts(agents) })
              } catch (e) {
                return sendJsonLocal(res, 200, { ok: false, sessions: [], error: String((e && e.message) || e) })
              }
            },
          })
        apiRoute({
            kind: 'exact',
            path: '/api/jarvis/command',
            handler: async (req, res) => {
              if (String(req.method || 'GET').toUpperCase() !== 'POST') {
                return sendJsonLocal(res, 405, { ok: false, error: '只接受 POST' })
              }
              if (crossSiteWrite(req)) return sendJsonLocal(res, 403, { ok: false, error: '跨站请求已拒绝（仅同源页面可调用）' })
              const body = await readJsonBody(req).catch((e) => ({ __error: String(e.message || e) }))
              if (body && body.__error) return sendJsonLocal(res, 400, { ok: false, error: body.__error })
              const tool = String((body && body.tool) || '').trim()
              if (!tool) return sendJsonLocal(res, 400, { ok: false, error: '缺少 tool' })
              // v0.16.10：初始化通道——jarvis_store(mode=scaffold) 允许「存在但还没有 .jarvis/」的目录。
              //   白名单（safeWorkspaceArg）是 P0 越权读取防护，不能整体放宽；但"第一次初始化"
              //   不该逼用户先去 UI 开会话。放行面收窄到：只此一个工具的 scaffold 模式，
              //   且它只创建 .jarvis/ 骨架、不读用户文件 → 越权读取风险不成立。
              const isScaffoldInit = (() => {
                try {
                  const b = body || {}
                  return String(b.tool || '') === 'jarvis_store' && String((b.args || {}).mode || '').trim() === 'scaffold'
                } catch { return false }
              })()
              let askedRaw = ''
              try { const m = String((req && req.url) || '').match(/[?&]workspace=([^&]+)/); if (m) askedRaw = decodeURIComponent(m[1]) } catch { /* 忽略 */ }
              let projectDir = ''
              // 初始化通道优先：显式请求了 workspace + 是 scaffold 调用 → 直接用该目录，
              //   不经过 requestWorkspace（否则它会因白名单回退到 live 会话的 cwd，把初始化做错地方）。
              if (isScaffoldInit && askedRaw) {
                try {
                  const fsx2 = _require('node:fs')
                  const px2 = _require('node:path')
                  if (/^\/|^[A-Za-z]:[\\/]/.test(askedRaw) && fsx2.existsSync(askedRaw) && fsx2.statSync(askedRaw).isDirectory()) {
                    projectDir = px2.resolve(askedRaw)
                  }
                } catch { /* 非法 → 保持空 */ }
              }
              if (!projectDir) {
                try { projectDir = requestWorkspace(ctx, req) } catch { projectDir = '' }
              }
              if (!projectDir) return sendJsonLocal(res, 200, { ok: false, tool, error: '没有解析到工作区（带 ?workspace=<项目绝对路径>）' })
              // v0.16.10：初始化通道的真正的落地——建 .jarvis/ 骨架后直接返回。
              //   为什么不进 runCommand：工具执行链依赖真实 live 会话（DSH session store 校验），
              //   空工作区必然没有会话，造伪 agent 会被 `session ... is not live` 拒绝。
              //   这里只做"建目录骨架"这一件确定的事，不需要会话。
              if (isScaffoldInit && projectDir) {
                try {
                  const fsx3 = _require('node:fs')
                  const px3 = _require('node:path')
                  const root3 = px3.join(projectDir, '.jarvis')
                  let created = false
                  if (!fsx3.existsSync(root3)) {
                    for (const d of ['docs', 'cards', 'prototypes', 'reports', 'designs', 'scripts']) {
                      fsx3.mkdirSync(px3.join(root3, d), { recursive: true })
                    }
                    created = true
                  }
                  const projMd = px3.join(root3, 'project.md')
                  let wroteProject = false
                  if (!fsx3.existsSync(projMd)) {
                    const now3 = new Date().toISOString()
                    fsx3.writeFileSync(projMd, [
                      '# 项目记忆 · ' + (px3.basename(projectDir) || 'project'),
                      '',
                      '> 自动创建于 ' + now3 + '（初始化通道：jarvis_store(mode="scaffold")）。',
                      '> 请随进度把各节填成真实内容（换会话/压缩后靠它续接）。',
                      '',
                      '## 1. 当前进度', '（刚初始化，尚未开始）', '',
                      '## 2. 下一步', '（看清需求后进入 clarify）', '',
                      '## 3. 未决项', '（无）', '',
                      '## 4. 团队清单', '（未建队）', '',
                      '## 5. 关键决策与依据', '（无）', '',
                    ].join('\n'), 'utf8')
                    wroteProject = true
                  }
                  return sendJsonLocal(res, 200, {
                    ok: true, tool, workspace: projectDir,
                    result: `.jarvis/ 初始化完成：${root3}（${created ? '新建' : '已存在'}；project.md ${wroteProject ? '已创建' : '已存在，未覆盖'}）`
                      + '\n下一步：在该工作区打开一个 DSH 会话，即可走 clarify → decompose → design → build → 派活。',
                    value: { jarvisDir: root3, created, wroteProject },
                  })
                } catch (e) {
                  return sendJsonLocal(res, 200, {
                    ok: false, tool, workspace: projectDir,
                    error: `初始化 ${projectDir} 失败：${String((e && e.message) || e)}`,
                  })
                }
              }
              // v0.16.9：显式传了 workspace 但被白名单拒（空目录无 .jarvis/）时，别静默回退到
              //   别的工作区——那会让用户以为操作的是自己请求的目录。明确告诉他为什么被拒。
              try {
                if (askedRaw) {
                  const safe = (typeof safeWorkspaceArg === 'function') ? safeWorkspaceArg(askedRaw) : askedRaw
                  const viaInit = isScaffoldInit && projectDir === _require('node:path').resolve(askedRaw)
                  if (!safe && !viaInit) {
                    return sendJsonLocal(res, 200, {
                      ok: false, tool,
                      error: `请求的工作区 ${askedRaw} 未通过白名单（需要目录已存在且含 .jarvis/ 或 .agent-teams/）。`
                        + `如需初始化该工作区：用 jarvis_store(mode="scaffold") 先建 .jarvis/；`
                        + `或先在该目录开一个 DSH 会话让插件初始化。`
                        + `（本次调用已拒绝，未回退到其它工作区。）`,
                    })
                  }
                }
              } catch { /* 解析失败按原逻辑 */ }
              let agent = null
              try {
                const agents = ctx.get('agents')
                const wanted = String((body && body.agent) || '').trim()
                const list = sessionFacts(agents)
                const hit = wanted ? list.find((s) => s.id === wanted) : null
                agent = hit ? (agents.list() || []).find((a) => a && a.session && a.session.id === hit.id) : pickAgent(agents, projectDir)
              } catch { agent = null }
              // 工作区以绑定的 agent 的 cwd 为准：工具按该 cwd 落盘，闸也按该会话判定，
              // 不能出现"闸判 A 工作区、文件写 B 工作区"的错位（多会话时必现）。
              // v0.16.9：但**不允许静默切换**——目标工作区没有活跃会话时明确报错，
              //   否则请求 workspace=dba 会悄悄写到 other（实证污染）。
              try {
                const agentCwd = String((agent && agent.session && agent.session.header && agent.session.header.cwd) || '')
                if (agentCwd && agentCwd !== projectDir) {
                  return sendJsonLocal(res, 200, {
                    ok: false, tool,
                    error: `目标工作区 ${projectDir} 没有活跃会话（当前绑定的会话在 ${agentCwd}）。`
                      + `为避免把文件写到错误的工作区，本次调用已拒绝。请先在该工作区开一个会话，或带 ?agent=<该工作区的会话id>。`,
                  })
                }
              } catch { /* 保持原值 */ }
              const out = await runCommand({
                ctx,
                projectDir,
                tool,
                args: (body && body.args) || {},
                agent,
                allowNoAgent: isScaffoldInit,
                signal: AbortSignal.timeout(120000),
              })
              return sendJsonLocal(res, 200, { ...out, workspace: projectDir })
            },
          })

        // 0.95) 事件流（轮询式，SSE 留到 P1）：GET /api/jarvis/events?since=<seq>&limit=<n>
        //       源 = .jarvis/events.jsonl（append-only）；UI 用它画时间轴/做增量刷新。
        apiRoute({
            kind: 'exact',
            path: '/api/jarvis/events',
            handler: async (req, res) => {
              try {
                const cwd = requestWorkspace(ctx, req)
                if (!cwd) return sendJsonLocal(res, 200, { ok: true, active: false, events: [], lastSeq: 0, total: 0 })
                const url = String((req && req.url) || '')
                const since = Number((url.match(/[?&]since=(\d+)/) || [])[1] || 0)
                const limit = Number((url.match(/[?&]limit=(\d+)/) || [])[1] || 100)
                const tail = /[?&]tail=1/.test(String((req && req.url) || ''))
                const r = readEvents(cwd, { since, limit, tail })
                if (!r.events.length) {
                  try {
                    const snap = buildSnapshot(cwd, pluginMeta)
                    const syn = (snap.tasks && snap.tasks.byAssignee || []).slice(0, 40).map((t, i) => ({
                      seq: i + 1,
                      at: snap.generatedAt,
                      type: t.status === 'completed' ? 'task.completed' : t.status === 'in_progress' || t.status === 'claimed' ? 'task.started' : 'task.assigned',
                      data: { taskId: t.id, subject: t.subject, assignee: t.assignee, team: t.team, status: t.status },
                    }))
                    return sendJsonLocal(res, 200, { ok: true, schema: SNAPSHOT_SCHEMA, events: syn, lastSeq: syn.length, nextSeq: syn.length, hasMore: false, total: syn.length, synthetic: true })
                  } catch {}
                }
                return sendJsonLocal(res, 200, { ok: true, schema: SNAPSHOT_SCHEMA, ...r })
              } catch (e) {
                return sendJsonLocal(res, 200, { ok: false, events: [], error: String((e && e.message) || e) })
              }
            },
          })

        // 0.955) 实时事件流 SSE：GET /api/jarvis/stream?since=<seq>
        //   P0-2：秒级推送——连接先发一帧 event: snapshot（与 /api/jarvis/state 同源快照），
        //   之后每隔 ≤3s 推 event: events（自 since 起的增量，用 readEvents 的 nextSeq 推进）；
        //   无新事件推 `: keepalive` 注释行（不刷屏、不被中间层误判为断线）。
        //   ?interval=<ms> 仅供测试加速（夹在 200..3000，仍满足 ≤3s 承诺）。
        //   断线清理：req/res 的 close 事件清定时器（否则每条断连接漏一个 interval）。
        apiRoute({
          kind: 'exact',
          path: '/api/jarvis/stream',
          handler: async (req, res) => {
            const url = String((req && req.url) || '')
            const since0 = Math.max(0, Number((url.match(/[?&]since=(\d+)/) || [])[1] || 0))
            const intervalMs = Math.max(200, Math.min(3000, Number((url.match(/[?&]interval=(\d+)/) || [])[1] || 2000)))
            const headers = {
              'content-type': 'text/event-stream; charset=utf-8',
              'cache-control': 'no-store',
              connection: 'keep-alive',
            }
            try {
              res.writeHead(200, headers)
              if (typeof res.flushHeaders === 'function') res.flushHeaders()
            } catch { return undefined }
            let closed = false
            let since = since0
            const write = (chunk) => {
              if (closed) return
              try { res.write(chunk) } catch { closed = true }
            }
            // 首帧：全量快照（UI 先渲染，再接增量事件；与 /api/jarvis/state 同一 buildSnapshot 口径）
            try {
              const cwd = requestWorkspace(ctx, req)
              if (!cwd) {
                write('event: snapshot\ndata: ' + JSON.stringify({ ok: true, active: false, schema: SNAPSHOT_SCHEMA, reason: 'no workspace' }) + '\n\n')
              } else {
                try { maybeAutoGc(cwd) } catch { /* 自动 GC 失败不影响快照 */ }
                write('event: snapshot\ndata: ' + JSON.stringify({ ok: true, schema: SNAPSHOT_SCHEMA, demo: false, snapshot: buildSnapshot(cwd, pluginMeta) }) + '\n\n')
              }
            } catch (e) {
              write('event: snapshot\ndata: ' + JSON.stringify({ ok: false, schema: SNAPSHOT_SCHEMA, error: String((e && e.message) || e) }) + '\n\n')
            }
            const tick = () => {
              if (closed) return
              try {
                const cwd = requestWorkspace(ctx, req)
                if (!cwd) { write(': keepalive\n\n'); return }
                const r = readEvents(cwd, { since, limit: 200 })
                if (r && Array.isArray(r.events) && r.events.length) {
                  if (Number(r.nextSeq) > since) since = Number(r.nextSeq)
                  write('event: events\ndata: ' + JSON.stringify({ ok: true, schema: SNAPSHOT_SCHEMA, events: r.events, lastSeq: r.lastSeq, nextSeq: r.nextSeq, hasMore: Boolean(r.hasMore), total: r.total }) + '\n\n')
                } else {
                  write(': keepalive\n\n')
                }
              } catch {
                write(': keepalive\n\n')
              }
            }
            const timer = setInterval(tick, intervalMs)
            try { timer.unref?.() } catch { /* unref 不可用不影响 */ }
            const close = () => { closed = true; clearInterval(timer); try { res.end() } catch {} }
            if (req && typeof req.on === 'function') req.on('close', close)
            if (typeof res.on === 'function') res.on('close', close)
            return undefined
          },
        })

        // 0.945) 指令面：把界面上的一句话真投递进 DSH 会话（不是前端假回复）
        apiRoute({
            kind: 'exact',
            path: '/api/jarvis/chat',
            handler: async (req, res) => {
              if (String(req.method || 'GET').toUpperCase() !== 'POST') {
                return sendJsonLocal(res, 405, { ok: false, error: '只接受 POST' })
              }
              if (!sameOriginOk(req)) return sendJsonLocal(res, 403, { ok: false, error: '跨站消息被拒绝（同源校验失败）' })
              const body = await readJsonBody(req).catch((e) => ({ __error: String(e.message || e) }))
              if (body && body.__error) return sendJsonLocal(res, 400, { ok: false, error: body.__error })
              let projectDir = ''
              try { projectDir = requestWorkspace(ctx, req) } catch { projectDir = '' }
              const agents = (() => { try { return ctx.get('agents') } catch { return undefined } })()
              const list = (agents && typeof agents.list === 'function' ? agents.list() : []) || []
              if (!list.length) {
                return sendJsonLocal(res, 200, { ok: false, error: '没有活动会话：先在 DSH 里打开一个会话，界面才能把话投递给它' })
              }
              const wanted = String((body && body.agent) || '')
              // v0.16.9：不再回退到「任意工作区的会话」——那会把消息投进别的项目（和 command 端点
              //   跨工作区写文件是同一类污染）。目标工作区没有会话就明确报错。
              const agent = wanted
                ? list.find((a) => String((a.session && a.session.id) || '') === wanted)
                : pickAgent(agents, projectDir)
              if (!agent) {
                return sendJsonLocal(res, 200, {
                  ok: false,
                  error: wanted
                    ? `找不到会话：${wanted}`
                    : `工作区 ${projectDir || '(未解析)'} 没有活跃会话——请先在该工作区打开一个会话（避免把消息投到其它项目的会话）`,
                })
              }
              const out = deliverChat(agent, body && body.text)
              if (out.ok) {
                try { appendEvent(projectDir || '', 'chat', { sessionId: out.sessionId, chars: out.chars, messageId: out.messageId }) } catch {}
              }
              return sendJsonLocal(res, 200, out)
            },
          })

        // 0.947) 中途干预：对**正在跑的子会话**说一句话（贾维斯式「等等，换个做法」）
        //
        //   与 /api/jarvis/chat 的区别：chat 把话投给主会话（等于让主会话去安排）；
        //   这里直接插进某个成员的当前这轮——宿主 `deliver(..., 'steer')` 会调
        //   agent.steer()，它立刻改变方向，而不是排到队尾等做完再听。
        //
        //   安全性：
        //     · 同源校验（与 chat 一致）；
        //     · 只允许对**本工作区执行器派出**的子会话投递（executor.isChild 双保险，
        //       executor 内部还会再查 children 集合），防止误投到别人的会话；
        //     · 长文本截断到 2000 字（这是插话，不是写公文）。
        apiRoute({
            kind: 'exact',
            path: '/api/jarvis/steer',
            handler: async (req, res) => {
              if (String(req.method || 'GET').toUpperCase() !== 'POST') {
                return sendJsonLocal(res, 405, { ok: false, error: '只接受 POST' })
              }
              if (!sameOriginOk(req)) return sendJsonLocal(res, 403, { ok: false, error: '跨站消息被拒绝（同源校验失败）' })
              const body = await readJsonBody(req).catch((e) => ({ __error: String(e.message || e) }))
              if (body && body.__error) return sendJsonLocal(res, 400, { ok: false, error: body.__error })
              const childId = String((body && body.childId) || '').trim()
              const text = String((body && body.text) || '').trim().slice(0, 2000)
              if (!childId) return sendJsonLocal(res, 200, { ok: false, error: '缺少 childId（要跟哪个会话说话）' })
              if (!text) return sendJsonLocal(res, 200, { ok: false, error: '要说的话是空的' })
              let projectDir = ''
              try { projectDir = requestWorkspace(ctx, req) } catch { projectDir = '' }
              if (!projectDir) return sendJsonLocal(res, 200, { ok: false, error: '拿不到工作区，无法定位执行器' })
              try {
                const executor = dshExecutorFor(projectDir, () => null)
                const out = await executor.steerChild(childId, text, null)
                if (out && out.ok) {
                  try { appendEvent(projectDir, 'steer', { childId, chars: text.length, degraded: !!out.degraded }) } catch {}
                  return sendJsonLocal(res, 200, { ok: true, delivered: true, degraded: !!out.degraded,
                    note: out.degraded ? '宿主不支持立即打断，已排到它的下一轮' : '已插入它的当前这轮' })
                }
                return sendJsonLocal(res, 200, { ok: false, error: (out && out.error) || '投递失败' })
              } catch (e) {
                return sendJsonLocal(res, 200, { ok: false, error: String((e && e.message) || e) })
              }
            },
          })

        // 0.96) 语音设置（全局）+ TTS 代理：
        //   GET /api/jarvis/greeting → 大模型动态问候（工作区感知；失败回落真实数据模板，绝不返回固定的"早上好"）
        let __greetCache = { key: '', at: 0, text: '', workspace: null }
        apiRoute({
            kind: 'exact',
            path: '/api/jarvis/greeting',
            handler: async (req, res) => {
              try {
                const cwd = requestWorkspace(ctx, req)
                if (!cwd) return sendJsonLocal(res, 200, { ok: true, text: '', persona: personaLine('idle'), workspace: null, reason: 'no workspace' })
                const snap = buildSnapshot(cwd, pluginMeta)
                const ws = (snap && snap.workspace) || { cwd }
                const hour = new Date().getHours()
                const stage = (snap && snap.stage) || {}
                const cacheKey = cwd + '|' + String(stage.stage || '') + '|' + hour
                if (__greetCache.key === cacheKey && Date.now() - __greetCache.at < 5 * 60 * 1000) {
                  return sendJsonLocal(res, 200, { ok: true, text: __greetCache.text, persona: personaLine('greeting'), workspace: ws, cached: true })
                }
                const daytime = hour < 11 ? '上午' : hour < 14 ? '中午' : hour < 18 ? '下午' : '晚上'
                const openTasks = (snap && snap.tasks && snap.tasks.open) || 0
                const employees = (snap && snap.company && snap.company.employees) || (snap && snap.employees) || []
                const empCount = Array.isArray(employees) ? employees.length : 0
                const blockers = (snap && snap.board && snap.board.blockers) || []
                const fallback = `${daytime === '晚上' ? '晚上好' : daytime === '上午' ? '早上好' : daytime + '好'}，先生。当前工作区 ${ws.name || ws.cwd || cwd}（${ws.cwd || cwd}），处于「${stage.label || '未接入'}」阶段（${stage.index || 0}/${stage.total || 6}），未完成任务 ${openTasks} 项、员工 ${empCount} 人${blockers.length ? '、阻塞 ' + blockers.length + ' 项' : ''}。`
                let text = ''
                try {
                  const llm = ctx.get('llm')
                  const dm = ctx.get('agentDefaultModel')
                  const sel = dm && typeof dm.currentSelection === 'function' ? dm.currentSelection() : null
                  if (llm && typeof llm.stream === 'function' && sel && sel.provider && sel.model) {
                    const prompt = [
                      `现在是${daytime}（本地时间 ${new Date().toLocaleString('zh-CN')}）。`,
                      `你是贾维斯（数字员工公司主面板），正在工作区「${ws.name || ''}」（${ws.cwd || cwd}）。`,
                      `当前阶段：${stage.label || '未接入'}（${stage.index || 0}/${stage.total || 6}）；未完成任务 ${openTasks} 项；员工 ${empCount} 人；` + (blockers.length ? `阻塞 ${blockers.length} 项。` : '无阻塞。'),
                      '请用中文写 1 句符合当前时段的问候 + 1 句基于上述真实数据的工作简报（可提一句下一步该做什么）。不要编造任何数字或事件，不要超过 80 字。',
                    ].join('\n')
                    for await (const ch of llm.stream({
                      provider: sel.provider,
                      model: sel.model,
                      temperature: 0.6,
                      maxTokens: 160,
                      system: '你是贾维斯，语气沉稳、简洁、只依据给定数据陈述。',
                      messages: [{ role: 'user', content: prompt }],
                    })) {
                      if (ch && ch.type === 'text-delta' && typeof ch.text === 'string') text += ch.text
                      if (ch && ch.type === 'finish' && ch.reason && ch.reason.kind === 'error') break
                    }
                  }
                } catch (e) { text = '' }
                const finalText = String(text || '').trim() || fallback
                __greetCache = { key: cacheKey, at: Date.now(), text: finalText, workspace: ws }
                return sendJsonLocal(res, 200, { ok: true, text: finalText, persona: personaLine('greeting'), workspace: ws })
              } catch (e) {
                return sendJsonLocal(res, 200, { ok: false, error: String((e && e.message) || e) })
              }
            },
          })
        //   GET /api/jarvis/persona → 助手名字（设置里可配置，默认 Jarvis；wings 页称呼与唤醒词共用）
        apiRoute({
            kind: 'exact',
            path: '/api/jarvis/persona',
            handler: async (req, res) => {
              try {
                const name = String((PLUGIN_CONFIG && PLUGIN_CONFIG.name) || 'Jarvis').trim() || 'Jarvis'
                const lang = (PLUGIN_CONFIG && PLUGIN_CONFIG.lang) === 'en' ? 'en' : 'zh'
                const voiceEnabled = !(PLUGIN_CONFIG && PLUGIN_CONFIG.voiceEnabled === false)
                return sendJsonLocal(res, 200, { ok: true, name, lang, voiceEnabled, line: personaLine('greeting') })
              } catch (e) {
                return sendJsonLocal(res, 200, { ok: true, name: 'Jarvis', lang: 'zh', voiceEnabled: true })
              }
            },
          })
        //   GET  /api/jarvis/voice  → 配置（apiKey 掩码）+ 音色/模型预设
        //   PUT  /api/jarvis/voice  → 保存（apiKey 空字符串 = 保留原值）
        //   POST /api/jarvis/tts    → 代理到 OpenAI 兼容 /audio/speech（key 不出本机）
        apiRoute({
            kind: 'exact',
            path: '/api/jarvis/voice',
            handler: async (req, res) => {
              try {
                if (String(req.method || 'GET').toUpperCase() === 'PUT' || String(req.method || '').toUpperCase() === 'POST') {
                  if (crossSiteWrite(req)) return sendJsonLocal(res, 403, { ok: false, error: '跨站请求已拒绝（仅同源页面可保存配置）' })
                  const body = await readJsonBody(req)
                  if (!body || typeof body !== 'object') return sendJsonLocal(res, 400, { ok: false, error: '请求体必须是 JSON' })
                  const saved = saveVoiceConfig(body)
                  return sendJsonLocal(res, 200, { ok: true, config: publicVoiceState(effectiveVoiceState(saved)), presets: VOICE_PRESETS })
                }
                return sendJsonLocal(res, 200, { ok: true, config: publicVoiceState(effectiveVoiceState(readVoiceConfigRaw())), presets: VOICE_PRESETS })
              } catch (e) {
                return sendJsonLocal(res, 500, { ok: false, error: String((e && e.message) || e) })
              }
            },
          })
        apiRoute({
            kind: 'exact',
            path: '/api/jarvis/tts',
            handler: async (req, res) => {
              if (crossSiteWrite(req)) return sendJsonLocal(res, 403, { ok: false, error: '跨站请求已拒绝（仅同源页面可调用）' })
              const body = await readJsonBody(req).catch(() => null)
              const text = String((body && body.text) || '').trim()
              if (!text) return sendJsonLocal(res, 400, { ok: false, error: '缺少 text' })
              if (text.length > 1200) return sendJsonLocal(res, 400, { ok: false, error: 'text 过长（>1200 字）' })
              const cfg = effectiveVoiceConfig(readVoiceConfigRaw())
              // ── 阿里云百炼（DashScope）qwen-tts / CosyVoice：非 OpenAI 协议，单独适配 ──
              if (cfg.provider === 'aliyun') {
                if (!cfg.apiKey) return sendJsonLocal(res, 400, { ok: false, error: '未配置阿里云百炼 API Key', fallback: 'browser', hint: '在设置里填 DashScope API Key（百炼控制台 → API-KEY），有免费额度' })
                try {
                  const base = String(cfg.baseUrl || 'https://dashscope.aliyuncs.com').replace(/\/+$/, '')
                  const modelName = String((body && body.model) || cfg.model || 'qwen-tts')
                  const voiceName = String((body && body.voice) || cfg.voice || 'Cherry')
                  const upstream = await fetch(base + '/api/v1/services/aigc/multimodal-generation/generation', {
                    method: 'POST',
                    headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.apiKey}` },
                    body: JSON.stringify({ model: modelName, input: { text, voice: voiceName }, parameters: {} }),
                    signal: AbortSignal.timeout(45000),
                  })
                  const j = await upstream.json().catch(() => null)
                  const audioUrl = j && j.output && j.output.audio && j.output.audio.url
                  const b64 = j && j.output && j.output.audio && j.output.audio.data
                  if (b64) {
                    const buf = Buffer.from(String(b64), 'base64')
                    res.writeHead(200, { 'content-type': 'audio/wav', 'content-length': String(buf.length), 'cache-control': 'no-store' })
                    res.end(buf)
                    return undefined
                  }
                  if (!audioUrl) return sendJsonLocal(res, 502, { ok: false, error: 'DashScope 未返回音频', detail: JSON.stringify(j || {}).slice(0, 300) })
                  const audio = await fetch(audioUrl, { signal: AbortSignal.timeout(45000) })
                  if (!audio.ok) return sendJsonLocal(res, 502, { ok: false, error: `音频下载失败 ${audio.status}` })
                  const buf = Buffer.from(await audio.arrayBuffer())
                  res.writeHead(200, { 'content-type': audio.headers.get('content-type') || 'audio/wav', 'content-length': String(buf.length), 'cache-control': 'no-store' })
                  res.end(buf)
                  return undefined
                } catch (e) {
                  return sendJsonLocal(res, 502, { ok: false, error: '阿里云 TTS 调用失败', detail: String((e && e.message) || e), fallback: 'browser' })
                }
              }
              const endpoint = speechEndpoint(cfg)
              if (cfg.provider !== 'openai' || !endpoint || !cfg.apiKey) {
                return sendJsonLocal(res, 400, {
                  ok: false,
                  error: '未配置语音模型（provider/baseUrl/apiKey 不全）',
                  fallback: 'browser',
                  hint: '在界面的「语音设置」里配置 OpenAI 兼容 TTS 服务，或直接用浏览器语音',
                })
              }
              // P0-3 人格/情绪透传：只给**支持这些参数**的 OpenAI 兼容上游发（instructions 是 OpenAI 官方参数；
              // emotion/style 是部分兼容网关的扩展）。没有值就**不下发**（空字段不污染上游请求体）。
              // 阿里云 DashScope 分支不支持这些参数 → 直接忽略（上面已回落），不硬塞。
              const voiceExtras = {}
              const instructions = String((body && body.instructions) || cfg.instructions || '').trim()
              const emotion = String((body && body.emotion) || cfg.emotion || '').trim()
              const style = String((body && body.style) || cfg.style || '').trim()
              if (instructions) voiceExtras.instructions = instructions
              if (emotion) voiceExtras.emotion = emotion
              if (style) voiceExtras.style = style
              try {
                const upstream = await fetch(endpoint, {
                  method: 'POST',
                  headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.apiKey}` },
                  body: JSON.stringify({
                    model: String((body && body.model) || cfg.model || 'tts-1'),
                    voice: String((body && body.voice) || cfg.voice || 'nova'),
                    input: text,
                    speed: Number((body && body.speed) || cfg.speed || 0.95),
                    response_format: 'mp3',
                    ...voiceExtras,
                  }),
                  signal: AbortSignal.timeout(45000),
                })
                if (!upstream.ok) {
                  const detail = await upstream.text().catch(() => '')
                  return sendJsonLocal(res, 502, { ok: false, error: `上游 TTS ${upstream.status}`, detail: detail.slice(0, 300) })
                }
                const buf = Buffer.from(await upstream.arrayBuffer())
                res.writeHead(200, {
                  'content-type': upstream.headers.get('content-type') || 'audio/mpeg',
                  'content-length': String(buf.length),
                  'cache-control': 'no-store',
                })
                res.end(buf)
                return undefined
              } catch (e) {
                return sendJsonLocal(res, 502, { ok: false, error: 'TTS 调用失败', detail: String((e && e.message) || e), fallback: 'browser' })
              }
            },
          })

        // 0.5) 语音识别（ASR）代理——解决「国内网络下 webkitSpeechRecognition 不可用」。
        //   POST /api/jarvis/asr  { audio: <base64>, mime: 'audio/webm;codecs=opus', lang?: 'zh' }
        //   → { ok, text } | { ok:false, code:'MODEL_NOT_OPEN'|..., error, hint, fallback:'text' }
        //
        //   为什么走这个通道：浏览器的 webkitSpeechRecognition 依赖 Google 语音服务，
        //   国内网络访问不到 → 立刻 network 错误，而代码里 no-speech/aborted 被静默吞掉，
        //   用户看到的就是「对着麦克风说话没反应」。
        //   服务端 ASR 不依赖浏览器与网络环境，只要 API key 有效就能用。
        //
        //   供应商：火山方舟（Ark）的多模态模型，走标准 chat/completions 传 base64 音频。
        //   ⚠️ 账号必须先在方舟控制台开通对应模型，否则返回 ModelNotOpen——
        //     这种错误要如实告诉用户「去控制台开通」，不能静默降级成"没听清"。
        //   模型 id 可用环境变量 JARVIS_ASR_MODEL 覆盖，开通后无需改代码。
        apiRoute({
            kind: 'exact',
            path: '/api/jarvis/asr',
            handler: async (req, res) => {
              if (String(req.method || 'GET').toUpperCase() !== 'POST') {
                return sendJsonLocal(res, 405, { ok: false, error: '只接受 POST' })
              }
              if (crossSiteWrite(req)) return sendJsonLocal(res, 403, { ok: false, error: '跨站请求已拒绝（仅同源页面可调用）' })
              // 音频 base64 体积大：单独放宽请求体上限（20MB ≈ 约 1 分钟 opus）
              const body = await readJsonBody(req, 20 * 1024 * 1024).catch((e) => ({ __err: e }))
              if (!body || body.__err) return sendJsonLocal(res, 400, { ok: false, error: '请求体解析失败：' + String((body && body.__err && body.__err.message) || '') })
              const b64 = String((body && body.audio) || '').replace(/^data:[^,]*,/, '')
              if (!b64) return sendJsonLocal(res, 400, { ok: false, error: '缺少 audio（base64）' })
              if (b64.length > 18 * 1024 * 1024) return sendJsonLocal(res, 400, { ok: false, error: '音频过大（>18M base64），请缩短录音时长' })
              const mime = String((body && body.mime) || 'audio/webm').split(';')[0] || 'audio/webm'
              const fmt = /wav/.test(mime) ? 'wav' : /mp3|mpeg/.test(mime) ? 'mp3' : /ogg/.test(mime) ? 'ogg' : /mp4|m4a|aac/.test(mime) ? 'm4a' : 'webm'

              // key 来源：优先 voice.json 里配的 Ark provider，其次进程环境的 ARK_API_KEY
              //（DSH 的 .credentials.yaml 会在启动时注入）。都没有就明确报"没配 key"。
              let apiKey = String(process.env.ARK_API_KEY || '').trim()
              let baseUrl = 'https://ark.cn-beijing.volces.com/api/v3'
              let model = String(process.env.JARVIS_ASR_MODEL || 'doubao-seed-2-0-lite-260428').trim()
              try {
                const cfg = effectiveVoiceConfig(readVoiceConfigRaw())
                if (!apiKey && cfg && cfg.provider === 'ark' && cfg.apiKey) {
                  apiKey = String(cfg.apiKey)
                  if (cfg.baseUrl) baseUrl = String(cfg.baseUrl).replace(/\/+$/, '')
                  if (cfg.model) model = String(cfg.model)
                }
              } catch { /* 配置读不到就用环境变量 */ }
              if (!apiKey) {
                return sendJsonLocal(res, 400, {
                  ok: false, code: 'NO_KEY', fallback: 'text',
                  error: '未配置语音识别服务：找不到 ARK_API_KEY',
                  hint: '在 /root/.dsh/.credentials.yaml 配 ARK_API_KEY，或在「语音设置」里配置方舟 provider；没有 key 时语音不可用，请用文字输入',
                })
              }
              try {
                // Ark 走 OpenAI 兼容 chat/completions；音频按 OpenAI 的 input_audio 形状传。
                // 音频格式字段与字段名都放在请求体里，便于开通后用自验脚本确认。
                const upstreamBody = {
                  model,
                  messages: [{
                    role: 'user',
                    content: [
                      { type: 'input_audio', input_audio: { data: b64, format: fmt } },
                      { type: 'text', text: String((body && body.prompt) || '请把这这段语音逐字转写成文字，只输出转写结果，不要任何解释、不要标点以外的修饰。') },
                    ],
                  }],
                  max_tokens: 1024,
                  temperature: 0,
                }
                const upstream = await fetch(baseUrl.replace(/\/+$/, '') + '/chat/completions', {
                  method: 'POST',
                  headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
                  body: JSON.stringify(upstreamBody),
                  signal: AbortSignal.timeout(60000),
                })
                const txt = await upstream.text().catch(() => '')
                let j = null
                try { j = JSON.parse(txt) } catch { j = null }
                if (!upstream.ok) {
                  const code = String((j && j.error && j.error.code) || '')
                  // 模型没开通：这是账号权限问题，必须点明"去控制台开通"，不能伪装成"没听清"
                  if (/ModelNotOpen|not activated|InvalidEndpointOrModel/i.test(code + ' ' + txt)) {
                    return sendJsonLocal(res, 503, {
                      ok: false, code: 'MODEL_NOT_OPEN', fallback: 'text',
                      error: `语音识别模型未开通：${model}`,
                      hint: '登录火山方舟控制台 → 开通管理 → 激活该模型（或设置环境变量 JARVIS_ASR_MODEL 换成已开通的模型），之后无需改代码即可使用',
                      model,
                    })
                  }
                  return sendJsonLocal(res, 502, {
                    ok: false, code: 'UPSTREAM_ERROR', fallback: 'text',
                    error: `语音识别上游 ${upstream.status}`,
                    detail: txt.slice(0, 300), model,
                  })
                }
                const out = String((j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || '').trim()
                if (!out) {
                  return sendJsonLocal(res, 200, { ok: false, code: 'EMPTY', fallback: 'text', error: '没有识别出内容（可能是静音或说话太轻）', model })
                }
                return sendJsonLocal(res, 200, { ok: true, text: out.slice(0, 2000), model })
              } catch (e) {
                const msg = String((e && e.message) || e)
                const timedOut = /timeout|aborted/i.test(msg)
                return sendJsonLocal(res, 502, {
                  ok: false, code: timedOut ? 'TIMEOUT' : 'CALL_FAILED', fallback: 'text',
                  error: timedOut ? '语音识别超时' : '语音识别调用失败',
                  detail: msg.slice(0, 300), model,
                })
              }
            },
          })

        // 0) 官方 UI 入口（T8/T9）：GET /jarvis-ui → 302 跳 /jarvis-office/jarvis.html。
        //    T9 起指向「本公司数据适配页」（左侧实时数据面板 + PixOffice 场景 iframe）；
        //    Wings 起默认进全息 Wings UI（/jarvis-wings）；?ui=legacy 回退 v2 数据适配页。
        //    上游 demo 页 /jarvis-office/office/index.html 保持不动（仍可直接访问，用于对照）。
        //    必须是 exact route 且注册在 prefix 静态路由之前（否则前缀路由会先吃掉匹配）。
        ctx.effect(() =>
          webSvc2.register({
            kind: 'exact',
            path: '/jarvis-ui',
            handler: async (req, res) => {
              try {
                const url = String((req && req.url) || '')
                const wantLegacy = PLUGIN_CONFIG.ui === 'legacy' ? !/[?&]ui=wings/.test(url) : /[?&]ui=legacy/.test(url)
                // 转发上下文参数：入口常带 ?session=<id>（来自会话头部的贾维斯按钮），
                // 少了它，302 之后的页面不知道「你从哪个会话进来」，
                // 后端只能自己挑「谁有活」→ 显示别的项目的数据（用户实测反馈过）。
                const passthrough = []
                try {
                  const q = new URL(url, 'http://x').searchParams
                  for (const k of ['session', 'workspace', 'embedded']) {
                    const v = q.get(k)
                    if (v) passthrough.push(k + '=' + encodeURIComponent(v))
                  }
                } catch { /* 解析失败就不带参数 */ }
                const destBase = wantLegacy ? '/jarvis-office/v2/index.html' : '/jarvis-wings'
                const dest = destBase + (passthrough.length ? '?' + passthrough.join('&') : '')
                res.writeHead(302, { location: dest, 'cache-control': 'no-store' })
                res.end(`→ ${dest}`)
              } catch {}
            },
          })
        )
        // 0.98) Wings 静态资源（页内相对图片/素材）：/jarvis-wings-assets/* → webui/*
        ctx.effect(() =>
          webSvc2.register({
            kind: 'prefix',
            path: '/jarvis-wings-assets',
            handler: async (req, res) => {
              try {
                const url = String((req && req.url) || '/')
                let rel = decodeURIComponent(url.split('?')[0].replace(/^\/jarvis-wings-assets\/?/, ''))
                if (!rel || rel.includes('..')) { res.writeHead(404); return res.end('not found') }
                const abs = path.join(webuiRoot, rel)
                if (!abs.startsWith(webuiRoot)) { res.writeHead(403); return res.end('forbidden') }
                const ext = path.extname(abs).toLowerCase()
                const types = { '.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.gif':'image/gif','.svg':'image/svg+xml','.mp3':'audio/mpeg','.wav':'audio/wav','.json':'application/json; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8' }
                const data = fsm.readFileSync(abs)
                res.writeHead(200, { 'content-type': types[ext] || 'application/octet-stream', 'cache-control': 'no-cache' })
                return res.end(data)
              } catch {
                try { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); res.end('not found') } catch {}
              }
            },
          })
        )
        // 0.984) 当前会话近期汇报：读 DSH 会话转录（zstd 压缩 JSONL）最后若干条 assistant 文本
        //   为什么：主页面卡片要跟得上「DSH 会话里已经汇报的进度」，而不是只看 team.json 任务
        apiRoute({
            kind: 'exact',
            path: '/api/jarvis/session-recent',
            handler: async (req, res) => {
              try {
                const url = String((req && req.url) || '')
                const sid = (url.match(/[?&]session=([^&]+)/) || [])[1] || ''
                const cwd = requestWorkspace(ctx, req)
                if (!sid || !cwd) return sendJson(res, 200, { ok: true, reports: [] })
                const os = _require('node:os')
                const cp = _require('node:child_process')
                const enc = '--' + String(cwd).replace(/^\//, '').replace(/\//g, '-') + '--'
                const base = path.join(os.homedir(), '.dsh/sessions', enc, sid)
                let file = path.join(base, 'session.v4.jsonl.zstd')
                if (!fsm.existsSync(file)) file = ''
                if (!file) return sendJson(res, 200, { ok: true, reports: [], reason: 'no transcript' })
                const text = cp.execSync(`zstdcat "${file}" | tail -n 400`, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: 20000 })
                const reports = []
                for (const line of text.split('\n')) {
                  if (!line.trim()) continue
                  try {
                    const e = JSON.parse(line)
                    if (e.type !== 'assistant/message') continue
                    const msg = (e.data && e.data.message) || {}
                    const parts = Array.isArray(msg.content) ? msg.content : []
                    const body = parts.filter((x) => x && x.type === 'text').map((x) => String(x.text || '')).join(' ').trim()
                    if (!body) continue
                    if (/^<[^>]+>/.test(body) && body.length < 120) continue
                    reports.push({ time: Number(e.time || 0), text: body.slice(0, 600) })
                  } catch { /* 坏行跳过 */ }
                }
                const last = reports.slice(-6).reverse()
                return sendJson(res, 200, { ok: true, reports: last })
              } catch (e) {
                return sendJson(res, 200, { ok: false, reports: [], error: String((e && e.message) || e).slice(0, 200) })
              }
            },
          })
        // 0.985) 动态结果页：<项目>/.jarvis/pages/*.html（Jarvis 按用户问题现写的展示页；GC 24h 回收）
        //   GET /api/jarvis/pages → 卡片元数据（id/title/updatedAt/ageHours/url/summary）
        apiRoute({
            kind: 'exact',
            path: '/api/jarvis/pages',
            handler: async (req, res) => {
              try {
                const cwd = requestWorkspace(ctx, req)
                if (!cwd) return sendJson(res, 200, { ok: true, pages: [] })
                const dir = path.join(cwd, '.jarvis/pages')
                let names = []
                try { names = fsm.readdirSync(dir).filter((n) => n.endsWith('.html')) } catch { names = [] }
                const pages = []
                for (const n of names.slice(0, 200)) {
                  const abs = path.join(dir, n)
                  try {
                    const st = fsm.statSync(abs)
                    const html = fsm.readFileSync(abs, 'utf8')
                    const title = (html.match(/<title[^>]*>([^<]{1,80})</i) || [])[1] || n.replace(/\.html$/i, '')
                    const desc = (html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']{1,140})["']/i) || [])[1] || ''
                    const id = n.replace(/\.html$/i, '')
                    pages.push({ id, title: String(title).trim(), description: String(desc).trim(), bytes: st.size, created: st.mtimeMs, updatedAt: st.mtime.toISOString(), ageHours: Math.round((Date.now() - st.mtimeMs) / 3600000), url: '/jarvis-pages/' + encodeURIComponent(n) })
                  } catch { /* 单个坏文件跳过 */ }
                }
                pages.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
                return sendJson(res, 200, { ok: true, pages })
              } catch (e) {
                return sendJson(res, 200, { ok: false, pages: [], error: String((e && e.message) || e) })
              }
            },
          })
        // 静态托管动态结果页（注入统一主题，保证「页面风格不会变化太大」）
        ctx.effect(() =>
          webSvc2.register({
            kind: 'prefix',
            path: '/jarvis-pages',
            handler: async (req, res) => {
              try {
                const url = String((req && req.url) || '/')
                const rel = decodeURIComponent(url.split('?')[0].replace(/^\/jarvis-pages\/?/, ''))
                if (!rel || rel.includes('..') || !rel.endsWith('.html')) { res.writeHead(404); return res.end('not found') }
                const cwd = requestWorkspace(ctx, req)
                if (!cwd) { res.writeHead(404); return res.end('no workspace') }
                const abs = path.join(cwd, '.jarvis/pages', rel)
                const html = fsm.readFileSync(abs, 'utf8')
                const THEME = `<style id="jarvis-page-theme">:root{color-scheme:dark}html,body{background:#02070d!important;color:#e8fbff!important;font-family:"Microsoft YaHei","Noto Sans SC",system-ui,sans-serif;margin:0}body{padding:18px 22px;line-height:1.65}a{color:#70eaff}h1,h2,h3{color:#dffbff;margin:.6em 0 .4em}table{border-collapse:collapse;width:100%;margin:12px 0}th,td{border:1px solid rgba(112,234,255,.18);padding:8px 10px;text-align:left;font-size:13px}th{background:rgba(9,30,44,.7);color:#9fe8ff}tr:nth-child(even) td{background:rgba(6,22,33,.5)}.badge,.chip{display:inline-block;padding:2px 8px;border:1px solid rgba(112,234,255,.3);border-radius:999px;color:#9fe8ff;font-size:11px}button,input,select{background:rgba(5,20,31,.8);color:#dffbff;border:1px solid rgba(112,234,255,.3);border-radius:4px;padding:4px 8px;font:inherit}canvas,svg,img{max-width:100%}code,pre{background:rgba(4,16,25,.85);color:#bfeaf7;padding:6px;border-radius:4px;overflow:auto}#jarvis-page-bar{position:fixed;right:14px;bottom:12px;font:10px/1.6 Consolas,monospace;color:#5f96aa;background:rgba(2,10,16,.75);border:1px solid rgba(112,234,255,.22);padding:4px 8px;border-radius:4px;z-index:9}#jarvis-page-bar b{color:#70eaff;font-weight:500}</style>`
                const banner = `<div id="jarvis-page-bar">JARVIS · 动态结果页 · <b>${rel.replace(/\.html$/i, '')}</b></div>`
                let out = html
                if (/<\/head>/i.test(out)) out = out.replace(/<\/head>/i, THEME + '</head>')
                else out = THEME + out
                if (/<body[^>]*>/i.test(out)) out = out.replace(/<body[^>]*>/i, (m) => m + banner)
                res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
                res.end(out)
                return undefined
              } catch (e) {
                try { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); res.end('not found') } catch {}
              }
            },
          })
        )
        // 0.99) Wings UI：GET /jarvis-wings → webui/jarvis-v2-wings.html（全息 3D 核心 + 真实任务点）。
        ctx.effect(() =>
          webSvc2.register({
            kind: 'exact',
            path: '/jarvis-wings',
            handler: async (req, res) => {
              try {
                const abs = path.join(webuiRoot, 'jarvis-v2-wings.html')
                if (!abs.startsWith(webuiRoot)) { res.writeHead(403); return res.end('forbidden') }
                const data = fsm.readFileSync(abs)
                res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
                res.end(data)
              } catch (e) {
                // Wings 文件缺失时回退 v2，保证入口永不 404
                res.writeHead(302, { location: '/jarvis-office/v2/index.html', 'cache-control': 'no-store' })
                res.end('→ /jarvis-office/v2/index.html')
              }
            },
          })
        )

        // 0.995) Wings 动态页面：Jarvis 现写现用、任务结束即归档。
        //   写入：Jarvis 用文件写工具把完整 HTML 写到 <workspace>/.jarvis/pages/<id>.html；
        //   读取：GET /jarvis-wings/dyn/<id>（touch lastAccess）；列表：GET /api/luke-jarvis/pages；
        //   归档：任务结束后空闲满 5 分钟 → 卡片下线，页面文件 collect() 进回收站（保留 30 天，可恢复）；
        //         回收站到期由 trash.purgeExpired 兜底彻底删除（同一套 30 天语义，不再物理直删）。
        const JARVIS_PAGE_IDLE_MS = 5 * 60 * 1000   // 任务结束后，页面再保留 5 分钟才归档
        const jarvisPagesDirOf = (cwd) => path.join(String(cwd || ''), '.jarvis', 'pages')
        const jarvisPageIdOk = (id) => /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(String(id || ''))
        const jarvisPagesReadJson = (file) => { try { return JSON.parse(fsm.readFileSync(file, 'utf8')) } catch { return {} } }
        const jarvisPagesWriteJson = (file, obj) => { try { fsm.mkdirSync(path.dirname(file), { recursive: true }); fsm.writeFileSync(file, JSON.stringify(obj, null, 1)) } catch {} }
        /** 工作区是否还有活：团队有未完成任务，或存在未结束的工作单。判定不出来时按「有活」处理（宁可不归档）。 */
        const jarvisWorkOpen = (cwd) => {
          try {
            const st = computeStage(cwd)
            if (st && st.artifacts && Number(st.artifacts.openTasks) > 0) return true
          } catch { /* 阶段算不出来：继续看工作单 */ }
          try {
            const tdir = path.join(String(cwd), '.jarvis', 'tickets')
            const names = fsm.readdirSync(tdir).filter((n) => /^ticket-.*\.json$/.test(n))
            for (const n of names) {
              try {
                const t = JSON.parse(fsm.readFileSync(path.join(tdir, n), 'utf8'))
                if (t && !t.ended) return true
              } catch { /* 单个坏文件跳过 */ }
            }
          } catch { /* 没有 tickets 目录 = 没有工作单 */ }
          return false
        }
        const jarvisPagesSweep = (dir, cwd) => {
          try {
            if (!fsm.existsSync(dir)) return
            const manFile = path.join(dir, 'manifest.json')
            const man = jarvisPagesReadJson(manFile)
            const now = Date.now()
            const openWork = jarvisWorkOpen(cwd)
            let changed = false
            for (const [id, meta] of Object.entries(man)) {
              const f = path.join(dir, id + '.html')
              if (!fsm.existsSync(f)) { delete man[id]; changed = true; continue }
              const m = meta || {}
              const createdNow = Number(fsm.statSync(f).mtimeMs) || 0
              const seen = Number(m.seenCreated) || 0
              // 工作区还有活：随时待用，清掉空闲计时（中途恢复任务必须清，否则会误归档在用页面）
              if (openWork) {
                if (seen !== createdNow || m.idleSince) {
                  man[id] = Object.assign({}, m, { seenCreated: createdNow })
                  delete man[id].idleSince
                  changed = true
                }
                continue
              }
              // 新写入/覆盖写 = 新内容：从这一刻重新计时，本轮不归档
              if (createdNow !== seen) {
                man[id] = Object.assign({}, m, { seenCreated: createdNow, idleSince: now })
                changed = true
                continue
              }
              // 工作区已空闲：首次记起点，满 5 分钟才归档
              if (!m.idleSince) { man[id] = Object.assign({}, m, { idleSince: now }); changed = true; continue }
              if (now - Number(m.idleSince) >= JARVIS_PAGE_IDLE_MS) {
                const rel = path.relative(String(cwd), f).replace(/\\/g, '/')
                const r = collect(String(cwd), [rel], '任务已结束，动态页面自动归档')
                if (r && r.collected && r.collected.length) {
                  delete man[id]; changed = true
                  console.log('[luke-jarvis] 动态页面归档（任务结束满 5 分钟）:', id)
                }
              }
            }
            if (changed) jarvisPagesWriteJson(manFile, man)
          } catch { /* 清扫失败不影响读取 */ }
        }
        ctx.effect(() =>
          webSvc2.register({
            kind: 'prefix',
            path: '/jarvis-wings/dyn',
            handler: async (req, res) => {
              try {
                const raw = decodeURIComponent(String((req && req.url) || '').split('?')[0].replace(/^\/jarvis-wings\/dyn\//, '').replace(/\.html$/, ''))
                if (!jarvisPageIdOk(raw)) { res.writeHead(403); return res.end('forbidden') }
                const cwd = requestWorkspace(ctx, req)
                const dir = jarvisPagesDirOf(cwd)
                const file = path.join(dir, raw + '.html')
                if (!cwd || !file.startsWith(dir) || !fsm.existsSync(file)) {
                  res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
                  return res.end('页面不存在或已归档（任务结束后自动归档，可在历史里查看）')
                }
                jarvisPagesSweep(dir, cwd)
                if (!fsm.existsSync(file)) {
                  res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
                  return res.end('页面刚刚归档，可在历史里查看')
                }
                const manFile = path.join(dir, 'manifest.json')
                const man = jarvisPagesReadJson(manFile)
                man[raw] = Object.assign({}, man[raw] || { title: raw, created: Date.now() }, { lastAccess: Date.now() })
                jarvisPagesWriteJson(manFile, man)
                const data = fsm.readFileSync(file)
                res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
                return res.end(data)
              } catch (e) {
                try { res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' }); res.end('error') } catch {}
              }
            },
          })
        )
        apiRoute({
            kind: 'exact',
            path: '/api/luke-jarvis/pages',
            handler: async (req, res) => {
              const send = (status, body) => {
                try { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)) } catch {}
              }
              try {
                const cwd = requestWorkspace(ctx, req)
                if (!cwd) return send(200, { ok: true, active: false, pages: [], archived: [] })
                const dir = jarvisPagesDirOf(cwd)
                jarvisPagesSweep(dir, cwd)
                const man = jarvisPagesReadJson(path.join(dir, 'manifest.json'))
                const pages = Object.entries(man)
                  .map(([id, m]) => ({ id, title: String((m && m.title) || id), created: Number((m && m.created) || 0), lastAccess: Number((m && m.lastAccess) || 0) }))
                  .sort((a, b) => b.created - a.created)
                  .slice(0, 12)
                // 已归档页面：从回收站里筛出 .jarvis/pages/ 下的条目（保留期内可查看）
                let archived = []
                try {
                  const t = listTrash(String(cwd))
                  // 回收站只记文件名，标题要从归档的 HTML 里读 <title>，读不到再退回文件名
                  const titleOf = (x) => {
                    try {
                      const dir = path.join(String(cwd), '.jarvis', 'trash', 'items', String(x.id))
                      const names = fsm.readdirSync(dir).filter((n) => n.endsWith('.html'))
                      if (!names.length) return ''
                      const html = fsm.readFileSync(path.join(dir, names[0]), 'utf8')
                      const m = html.match(/<title[^>]*>([^<]{1,80})</i)
                      return m ? String(m[1]).trim() : ''
                    } catch { return '' }
                  }
                  archived = (t.items || [])
                    .filter((x) => x.state === 'in-trash' && String(x.orig || '').replace(/\\/g, '/').startsWith('.jarvis/pages/'))
                    .map((x) => {
                      const fileId = String(x.orig).replace(/\\/g, '/').replace('.jarvis/pages/', '').replace(/\.html$/i, '')
                      const t2 = titleOf(x)
                      return {
                        trashId: String(x.id),
                        id: fileId,
                        title: t2 || fileId,
                        reason: String(x.reason || ''),
                        archivedAt: String(x.movedAt || ''),
                        daysLeft: Number(x.daysLeft || 0),
                      }
                    })
                    .sort((a, b) => b.archivedAt.localeCompare(a.archivedAt))
                    .slice(0, 60)
                } catch { archived = [] }
                return send(200, { ok: true, active: true, pages, archived })
              } catch (e) {
                return send(200, { ok: false, pages: [], archived: [], error: String((e && e.message) || e) })
              }
            },
          })
        // 0.996) 已归档页面只读查看：GET /jarvis-wings/archive/<trashId>
        //   归档页在回收站 .jarvis/trash/items/<trashId>/<原文件名>；只读返回，不改动保留期。
        ctx.effect(() =>
          webSvc2.register({
            kind: 'prefix',
            path: '/jarvis-wings/archive',
            handler: async (req, res) => {
              try {
                const raw = decodeURIComponent(String((req && req.url) || '').split('?')[0].replace(/^\/jarvis-wings\/archive\//, ''))
                if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(raw) || raw.includes('..')) {
                  res.writeHead(403); return res.end('forbidden')
                }
                const cwd = requestWorkspace(ctx, req)
                if (!cwd) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('没有工作区') }
                const itemDir = path.join(String(cwd), '.jarvis', 'trash', 'items', raw)
                if (!itemDir.startsWith(path.join(String(cwd), '.jarvis', 'trash', 'items'))) {
                  res.writeHead(403); return res.end('forbidden')
                }
                let names = []
                try { names = fsm.readdirSync(itemDir).filter((n) => n.endsWith('.html')) } catch { names = [] }
                if (!names.length) {
                  res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
                  return res.end('归档页不存在或已超过保留期被彻底删除')
                }
                const data = fsm.readFileSync(path.join(itemDir, names[0]))
                res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
                return res.end(data)
              } catch (e) {
                try { res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' }); res.end('error') } catch {}
              }
            },
          })
        )
        // 1) 快照接口：把 company-state.json 投影成 PixOffice 业务快照
        apiRoute({
            kind: 'exact',
            path: '/api/luke-jarvis/company',
            handler: async (req, res) => {
              const send = (status, body) => {
                try { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)) } catch {}
              }
              try {
                const cwd = requestWorkspace(ctx, req)
                if (!cwd) return send(200, { ok: true, active: false, reason: 'no workspace' })
                const target = path.join(cwd, '.jarvis/company-state.json')
                let state = null
                try { state = JSON.parse(fsm.readFileSync(target, 'utf8')) } catch { state = null }
                const rawSeq = Number(state && state.__seq) > 0 ? Number(state.__seq) : 0
                const seq = rawSeq > OFFICE_SEQ_BASE ? rawSeq : OFFICE_SEQ_BASE + (++officeSeq)
                const snap = toPixOfficeSnapshot(state || {}, { seq, workspaceId: 'jarvis-' + path.basename(cwd), workspaceName: (state && state.company && state.company.name) || 'Jarvis 数字员工公司' })
                return send(200, { ok: true, active: Boolean(state), snapshot: snap })
              } catch (e) {
                return send(200, { ok: false, active: false, error: String((e && e.message) || e) })
              }
            },
          })
        // 2) 静态托管 /jarvis-office/*
        ctx.effect(() =>
          webSvc2.register({
            kind: 'prefix',
            path: '/jarvis-office',
            handler: async (req, res) => {
              try {
                const url = String((req && req.url) || '/')
                let rel = decodeURIComponent(url.split('?')[0].replace(/^\/jarvis-office\/?/, ''))
                if (!rel || rel.endsWith('/')) rel += 'office/index.html'
                const abs = path.join(officeRoot, rel)
                if (!abs.startsWith(officeRoot)) { res.writeHead(403); return res.end('forbidden') }
                const data = fsm.readFileSync(abs)
                const ext = path.extname(abs).toLowerCase()
                res.writeHead(200, { 'content-type': MIME[ext] || 'application/octet-stream', 'cache-control': 'no-cache' })
                return res.end(data)
              } catch {
                try { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); res.end('not found') } catch {}
              }
            },
          })
        )
        // 2.1) PixOffice bundle 的根路径资源：/assets/office/* → office/assets/office/*
        //   为什么需要：上游 bundle 里资源基址是**硬编码**的 le({baseUrl:'/assets/office'})
        //   （office-DlFndzZI.js），core-sPzm0MZD.js 的 L 默认值同样是 '/assets/office'，
        //   且 __PIXOFFICE_CONFIG__ 只被读取 relayUrl、没有 baseUrl 入口——客户端无法改基址。
        //   本插件把场景托管在 /jarvis-office 下，若不补这条根映射，贴图会全部 404
        //   （表现为 "Failed to load /assets/office/reference-v1/room-whiteboard-v3.png"）。
        ctx.effect(() =>
          webSvc2.register({
            kind: 'prefix',
            path: '/assets/office',
            handler: async (req, res) => {
              try {
                const url = String((req && req.url) || '/')
                let rel = decodeURIComponent(url.split('?')[0].replace(/^\/assets\/office\/?/, ''))
                if (!rel) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('not found') }
                if (rel.includes('..')) { res.writeHead(403); return res.end('forbidden') }
                const abs = path.join(officeRoot, 'assets/office', rel)
                if (!abs.startsWith(officeRoot)) { res.writeHead(403); return res.end('forbidden') }
                const data = fsm.readFileSync(abs)
                const ext = path.extname(abs).toLowerCase()
                res.writeHead(200, { 'content-type': MIME[ext] || 'application/octet-stream', 'cache-control': 'no-cache' })
                return res.end(data)
              } catch {
                try { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); res.end('not found') } catch {}
              }
            },
          })
        )
        // 2.15) bundle 内部模块走根路径 /assets/*（Filter-*.js、WebGLRenderer-*.js 等 48 个
        //   按需 chunk，由 bundle 用 import.meta.url 拼出来，改 HTML 覆盖不到）。
        //
        //   ⚠️ 这条必须**先让 dsh 自己的前端通过**：dsh-web-frontend 的 index/vendor/fonts
        //   同样挂在 /assets/ 下。直接把所有 /assets/* 映射到 office/assets 会劫持 dsh 前端，
         //   表现为整站白屏（GET /assets/index-*.js 404、/entry 401）。这是踩过的坑，
        //   回滚过一次。
        //
        //   顺序：① 先按 dsh 自己的 dist/assets 找，命中就原样返回；
        //        ② 未命中才回落 office/assets（PixOffice 的 48 个文件名与 dsh 的 8 个不冲突，
        //           实测零交叉，所以两次查找不会指错）；
        //        ③ 两边都没有 → 404。
        //   dsh 前端目录用 dsh 自身解析（createRequire 指向 dsh 的 bin.js），
        //   因为 profile 的 node_modules 里没有这个包。
        const dshAssetsDir = (() => {
          try {
            // `which dsh` 往往是**符号链接**（node/bin/dsh → ../lib/node_modules/.../bin.js），
            // createRequire 不解引用，会从链接所在目录解析而找不到包。先 realpathSync 解引用。
            const cp = _require('node:child_process')
            const fsm0 = _require('node:fs')
            const raw = String(cp.execSync('command -v dsh 2>/dev/null || which dsh 2>/dev/null', { encoding: 'utf8', timeout: 3000 }) || '').trim().split('\n')[0]
            if (!raw) return ''
            let bin = raw
            try { bin = fsm0.realpathSync(raw) } catch { /* 保留原路径 */ }
            const req = createRequire(bin)
            const pkgPath = req.resolve('@deepseek-ai/dsh-web-frontend/package.json')
            return path.join(path.dirname(pkgPath), 'dist', 'assets')
          } catch { return '' }
        })()
        ctx.effect(() =>
          webSvc2.register({
            kind: 'prefix',
            path: '/assets',
            handler: async (req, res) => {
              try {
                const url = String((req && req.url) || '/')
                const relRaw = decodeURIComponent(url.split('?')[0].replace(/^\/assets\/?/, ''))
                if (!relRaw) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('not found') }
                if (relRaw.includes('..')) { res.writeHead(403); return res.end('forbidden') }

                // ① dsh 自己的前端优先（不存在 dshAssetsDir 时跳过）
                let abs = ''
                if (dshAssetsDir) {
                  const cand = path.join(dshAssetsDir, relRaw)
                  if (cand.startsWith(dshAssetsDir) && fsm.existsSync(cand)) abs = cand
                }
                // ② 回落：PixOffice bundle 的 chunk
                if (!abs) {
                  const cand = path.join(officeRoot, 'assets', relRaw)
                  if (cand.startsWith(officeRoot) && fsm.existsSync(cand)) abs = cand
                }
                if (!abs) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('not found') }

                const data = fsm.readFileSync(abs)
                const ext = path.extname(abs).toLowerCase()
                res.writeHead(200, { 'content-type': MIME[ext] || 'application/octet-stream', 'cache-control': 'no-cache' })
                return res.end(data)
              } catch {
                try { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); res.end('not found') } catch {}
              }
            },
          })
        )
        // 2.2) 角色资源根：/characters/* → office/characters/*
        //   上游 bundle 启动时调用 Ae('/characters') 注册角色图集根（registry.json 与各角色
        //   atlas/manifest/portrait + visuals/）。不映这条，人物贴图与角色数据同样 404。
        ctx.effect(() =>
          webSvc2.register({
            kind: 'prefix',
            path: '/characters',
            handler: async (req, res) => {
              try {
                const url = String((req && req.url) || '/')
                let rel = decodeURIComponent(url.split('?')[0].replace(/^\/characters\/?/, ''))
                if (!rel) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('not found') }
                if (rel.includes('..')) { res.writeHead(403); return res.end('forbidden') }
                const abs = path.join(officeRoot, 'characters', rel)
                if (!abs.startsWith(officeRoot)) { res.writeHead(403); return res.end('forbidden') }
                const data = fsm.readFileSync(abs)
                const ext = path.extname(abs).toLowerCase()
                res.writeHead(200, { 'content-type': MIME[ext] || 'application/octet-stream', 'cache-control': 'no-cache' })
                return res.end(data)
              } catch {
                try { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); res.end('not found') } catch {}
              }
            },
          })
        )
      }
    } catch {}
    // 0) 固定注入 jarvis 工作方式（每次请求都带，不依赖 skill、不受压缩影响）
    try {
      const sp = (ctx && ctx.systemPrompt) || (typeof ctx.get === 'function' ? ctx.get('systemPrompt') : undefined)
      if (sp && typeof sp.section === 'function') {
        ctx.effect(() =>
          sp.section({
            name: 'luke-jarvis:protocol',
            order: 118,
            // 全局 section 的 AssembleContext 只有 { scope, signal }，拿不到会话工作区；
            // 「当前第几步」由 tools/index.js 按 agent 注册 luke-jarvis:stage section 提供。
            text: () => JARVIS_SYSTEM_PROTOCOL,
          })
        )
      }
    } catch {}

    // 1) 模型工具：tools 已注入（ctx.tools 就绪）；对无注入能力的宿主/测试环境降级 ctx.get
    const toolsSvc =
      (ctx && ctx.tools) || (typeof ctx.get === 'function' ? ctx.get('tools') : undefined)
    // 工具注册失败的登记表（apply 末尾统一醒目汇报）
    const toolRegErrors = []
    if (toolsSvc && typeof toolsSvc.register === 'function') {
      // v0.16.12：**逐个注册、互不连坐**。原写法 `for (const def of TOOLS) ctx.effect(...)`
      //   里任一工具的 schema 不合法 → 整个循环效应失败 → 插件整块激活失败 → 全部工具静默消失，
      //   而 DSH 只打一行 warning（服务照常起、接口 200，极难发现）。v0.16.8 就踩过这个坑。
      for (const def of TOOLS) {
        const nm = String((def && def.name) || '(unnamed)')
        try {
          ctx.effect(() => toolsSvc.register(def))
        } catch (e) {
          const msg = String((e && e.message) || e)
          toolRegErrors.push({ name: nm, error: msg })
          console.error('[luke-jarvis] ⚠️ 工具 ' + nm + ' 注册失败（其余工具不受影响）：' + msg)
        }
      }
    } else {
      toolRegErrors.push({ name: '*', error: 'tools 服务不可用（模型工具全部未注册）' })
      console.error('[luke-jarvis] tools 服务不可用，模型工具未注册')
    }
    // 醒目汇总：注册失败 = 这些工具在会话里根本不存在（模型会报 unknown tool）
    if (toolRegErrors.length) {
      console.error('')
      console.error('╔══════════════════════════════════════════════════════════════╗')
      console.error('║ ⛔ luke-jarvis 有 ' + String(toolRegErrors.length).padEnd(2) + ' 个工具注册失败——这些工具在会话里不可用 ║')
      for (const t of toolRegErrors) console.error('║   - ' + t.name + '：' + String(t.error).slice(0, 56))
      console.error('║ 排查：output.schema 是否符合 DSH 契约（additionalProperties 必须为布尔）   ║')
      console.error('╚══════════════════════════════════════════════════════════════╝')
      console.error('')
    }

    // 1.5) 插件级硬拦截：顶层 captain 不得亲自执行（作用于**已存在**会话——preset 无法追溯修改时的兜底）
    //      顺序：captain 拦截（capability）→ 阶段网关（stage）→ 流程闸（具体工具前置条件）。
    //      阶段网关在前，是为了让「你走错阶段」的指引先于具体前置条件到达模型（方案设计 §2.3）。
    try {
      if (toolsSvc && typeof toolsSvc.guard === 'function') {
        ctx.effect(() => toolsSvc.guard(jarvisPrecheck))
        ctx.effect(() => toolsSvc.guard(captainExecutionGuard))
        ctx.effect(() => toolsSvc.guard(jarvisStageGate))
        ctx.effect(() => toolsSvc.guard(jarvisFlowGuard))
      }
    } catch {}

    // 1.6) 每个 agent 创建时立刻挂「当前阶段」段（含压缩/恢复提醒）——
    //      解决"新会话/上下文压缩后重建的 agent 在第一次调 jarvis 工具前看不到阶段"的问题：
    //      流程不靠记忆，每轮从 .jarvis/ 重算并注入；compact/resume/clear 明确提示先读回项目记忆。
    try {
      if (typeof ctx.on === 'function') {
        ctx.effect(() =>
          ctx.on('agent/created', (payload) => {
            const agent = payload && payload.agent
            if (!agent) return undefined
            // 阶段段 + 续接事实都在 section 的 text() 里每轮从磁盘重算——不需要记录 source
            ensureAgentStageSection(agent)
            return undefined
          }),
        )
      }
    } catch (e) {
      console.error('[luke-jarvis] agent/created 监听注册失败（阶段段仍会在首次 jarvis 工具调用时补挂）：', e && e.message)
    }

    // 1.7) jarvis 工作区会话权限自动钉扎（danger-full-access）——DSH 0.1.6+ 沙箱审批栈
    //      部署默认 workspace-write+ask 会让 jarvis 会话 SSH 远程读写/跨目录写文件碰壁
    //      （0.1.5 无此栈，升级后显现）。凡 cwd 有 .jarvis/ 的会话（含成员子会话）一律
    //      钉到全权限档；非 jarvis 会话与部署默认档不受影响；平台无权限服务则静默跳过。
    try {
      if (!bindJarvisPermission(ctx)) console.error('[luke-jarvis] 权限钉扎未注册（ctx.on 不可用，会话可用 /permission danger-full-access 手动切）')
    } catch (e) {
      console.error('[luke-jarvis] 权限钉扎注册失败（会话可用 /permission danger-full-access 手动切）：', e && e.message)
    }

    // 2) /jarvis 命令：commands 为可选服务——优先懒注入（就绪后自动注册），无 inject 能力时降级 get
    const registerJarvisCommand = (commandCtx) => {
      ctx.effect(() =>
        commandCtx.register({
          name: 'jarvis',
          description: '贾维斯数字员工公司（领域无关）：需求分级 → CEO 定领域流程(jarvis_process) → 现场蒸馏角色卡(jarvis_distill 校验) → 项目沉淀(jarvis_store) → 协同(jarvis_collab) → kickoff 会 → 独思(think_deep) → 黑板(board) → 按需二次会(review+essence) → 问题上行(escalate) → 能力补足(capability) → 收口',
          usage: '/jarvis <需求描述>',
          execute: async (agent, line) => {
            const r = jarvisCommand(line)
            return { kind: 'success', text: typeof r === 'string' ? r : r.content }
          },
        }),
      )
    }
    if (typeof ctx.inject === 'function') {
      ctx.inject(['commands'], registerJarvisCommand)
    } else {
      const commands = typeof ctx.get === 'function' ? ctx.get('commands') : undefined
      if (commands && typeof commands.register === 'function') registerJarvisCommand(commands)
      else console.error('[luke-jarvis] commands 服务不可用，/jarvis 命令未注册')
    }

    // ── Client RPC：读黑板（web 面板用）──
    // 仅当当前会话工作区存在 .jarvis/board.json 时返回内容，否则返回空（Client 不渲染）
    // 这样：用了 /jarvis 的会话（工作区有 .jarvis/）才有黑板面板，其他会话不显示 = 不入侵。
    // harness 为全局服务，就绪时间不定：internal/service 事件 + 有界轮询兜底，注册一次后停止。
    let boardRpcRegistered = false
    const registerBoardRpc = () => {
      if (boardRpcRegistered) return true
      if (!globalThis.harness || typeof globalThis.harness.handle !== 'function') return false
      try {
        ctx.effect(
          () =>
            globalThis.harness.handle('jarvis/board', async (args) => {
              const sessionId = args && args.sessionId ? String(args.sessionId) : ''
              try {
                // RPC 路径没有 req/res：用同一个解析器（无 query 时按 live 会话走），返回对象而非 HTTP
                const cwd = requestWorkspace(ctx, { url: '' })
                if (!cwd) return { items: [], active: false, reason: 'no workspace' }
                const boardPath = cwd + '/.jarvis/board.json'
                let fsSvc = null
                try { fsSvc = ctx.get('fs') } catch { fsSvc = null }
                if (!fsSvc || typeof fsSvc.readText !== 'function') {
                  return { items: [], error: 'fs 不可用' }
                }
                const target = await fsSvc.resolve(boardPath)
                if (!target) return { items: [], active: false, reason: 'no .jarvis' }
                const text = await fsSvc.readText(target)
                if (!text) return { items: [], active: false, reason: 'empty board' }
                let data = null
                try { data = JSON.parse(text) } catch { data = null }
                if (!data || !Array.isArray(data.items)) return { items: [], active: true, reason: 'bad json' }
                return {
                  items: data.items.map((it) => ({
                    id: String(it.id || ''),
                    role: String(it.role || ''),
                    type: String(it.type || '问题'),
                    content: String(it.content || '').slice(0, 200),
                    status: String(it.status || 'open'),
                    essenceChecked: Boolean(it.essenceChecked),
                  })),
                  active: true,
                  sessionId,
                }
              } catch (e) {
                return { items: [], error: String(e && e.message ? e.message : e) }
              }
            }),
        )
        boardRpcRegistered = true
        return true
      } catch {
        return false
      }
    }
    if (!registerBoardRpc()) {
      let tries = 0
      let timer = null
      try {
        ctx.on('internal/service', () => {
          if (!boardRpcRegistered) registerBoardRpc()
        })
      } catch { /* 事件钩子不可用时靠轮询兜底 */ }
      try {
        timer = ctx.setInterval(() => {
          tries += 1
          if (registerBoardRpc() || tries >= 20) {
            if (timer && typeof timer === 'function') timer()
          }
        }, 1500)
      } catch { /* 定时器不可用时静默（黑板 RPC 为可选能力） */ }
    }

    // ── 每日自动 GC（服务内定时器，不依赖界面轮询）────────────────────────────
    // 背景：原实现把 maybeAutoGc 挂在 /api/jarvis/state 上——客户不开界面就永远不跑。
    // 现在改为独立时钟：每小时醒一次，逐工作区检查「距上次 GC 是否满 24h」，
    // 满 24h 且工作区不忙才真正回收。真正的节流由 gc.js 的 gc.auto.json 负责。
    try {
      const gcTick = () => {
        const workspaces = []
        // 1) 有活动会话的工作区
        try {
          const agents = ctx.get('agents')
          const list = agents && typeof agents.list === 'function' ? agents.list() : []
          for (const a of Array.isArray(list) ? list : []) {
            const w = a && a.session && a.session.header && a.session.header.cwd
            if (typeof w === 'string' && w) workspaces.push(w)
          }
        } catch { /* 无 agents 服务 */ }
        // 2) 插件 apply 期解析到的工作区（服务重启后仍能覆盖）
        try { const w = getResolvedWorkspace(); if (w) workspaces.push(w) } catch { /* 无可解析工作区 */ }
        const uniq = [...new Set(workspaces)]
        for (const w of uniq) {
          try { maybeAutoGc(w) } catch { /* 单个工作区失败不影响其他 */ }
        }
      }
      const gcTimer = ctx.setInterval(gcTick, 60 * 60 * 1000)   // 每小时醒一次
      try { gcTimer.unref?.() } catch { /* unref 不可用不影响 */ }
      // 启动后 3 分钟先跑一次（避免和启动期其他初始化抢资源）
      try { const bootTimer = ctx.setTimeout?.(gcTick, 3 * 60 * 1000); bootTimer?.unref?.() } catch { /* setTimeout 不可用则等下一轮 */ }
    } catch { /* 定时器不可用时 GC 退化为按需调用（不影响插件主功能） */ }
}
