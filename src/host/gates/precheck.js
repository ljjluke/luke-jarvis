/** 调用前置体检（other 工作区会话实测缺陷的通用化修复）。
 *
 *  背景（真实会话取证 /opt/work/other）：
 *   ① 模型在 stage1 反复调 agent_teams_* → 得到英文报错 "you do not lead or belong to any active team yet"，
 *      模型不知道下一步该干什么，白烧一轮；
 *   ② 模型 glob 到 /root/.dsh（含数千依赖）→ "tool call timed out after 30000ms"，同样白烧一轮。
 *  设计：guard 在**调用发生前**拦截"必然失败/必然超时"的调用，直接给中文可执行指引；
 *        只拦确定会失败的场景，判不准一律放行（误拦比不拦更糟）。
 */
import { createRequire } from 'node:module'
const _require = createRequire(import.meta.url)

/** 大目录：命中即以"必然超时"拦下（这些目录单层就上千文件）。 */
const HUGE_ROOTS = [/^\/root\/\.dsh(\/|$)/, /^\/root\/\.nvm(\/|$)/, /\/node_modules(\/|$)/, /\/\.git(\/|$)/, /^\/$/, /^\/root$/, /^\/opt$/]
/** 只在"整仓扫"时才拦：模式本身过宽 + 路径是上述大目录。 */
const WIDE_PATTERNS = [/^\*\*?$/, /^\*\*\/\*$/, /^\*$/, /^\*\*\/\*\*$/]

function absOf(p, cwd) {
  const path = _require('node:path')
  const raw = String(p || '')
  if (!raw) return String(cwd || '')
  try { return path.resolve(String(cwd || process.cwd()), raw) } catch { return raw }
}

function isHuge(p) { return HUGE_ROOTS.some((re) => re.test(String(p || ''))) }

/** 有团队吗（.agent-teams 下至少一个 team.json）——只读判定，不猜。 */
function hasAnyTeam(cwd) {
  const fs = _require('node:fs')
  const path = _require('node:path')
  const dir = path.join(String(cwd || ''), '.agent-teams')
  try {
    for (const name of fs.readdirSync(dir)) {
      if (/^(archived?|_archive|\.)/i.test(name) || /-archive$/i.test(name)) continue
      if (fs.existsSync(path.join(dir, name, 'team.json'))) return true
    }
  } catch { /* 无目录 */ }
  return false
}

function sessionCwd(exec) {
  return String((exec && exec.agent && exec.agent.session && exec.agent.session.header && exec.agent.session.header.cwd) || '')
}

/** 主入口：返回字符串 = 拦截并给出指引；返回 undefined = 放行。 */
export function jarvisPrecheck(exec) {
  try {
    const name = String((exec && exec.name) || '')
    const args = (exec && exec.arguments) || {}
    const cwd = sessionCwd(exec)
    if (!cwd) return undefined

    // ① agent_teams_*：本部署（v0.15.7 起）已**移除** @nanmicoder/dsh-agent-teams 插件，这些工具根本没注册 →
    //   任何 agent_teams_* 调用（无论有无团队）都必然 ToolNotFoundError（英文 "unknown tool"）。模型看到英文报错往往
    //   反复重试/误判权限问题 → 白烧回合。这里**无条件拦**（不再以 hasAnyTeam 为前提）。
    if (/^agent_teams_/.test(name)) {
      return `【团队工具已移除】本部署不再挂 agent-teams 插件，${name} 这个工具不存在（调用必报英文 unknown tool，不要重试、不要换 agent_teams_ 系列的任何变体）。\n` +
        `本部署的建队/派活/盯控全部走 jarvis_* 工具：① jarvis_clarify 打磨需求 → 需求规格 md 文档 → jarvis_flowguard(step=clarify)；` +
        `② 拆解/方案各 step 的 jarvis_flowguard；③ 建队：jarvis_distill_guide → jarvis_distill 出角色卡 → jarvis_store 落卡 → jarvis_company 入职；` +
        `④ 派活：jarvis_dispatch_task(assignee, subject, description, acceptance)；⑤ 盯控/回报：jarvis_ticket(list/get/report)，卡住用 jarvis_ticket(retry)。\n` +
        `想确认团队现状：jarvis_ticket(action=list) 或 jarvis_company(mode=snapshot)。`
    }

    // ② glob/grep 扫大目录或通配整仓 → 30s 超时必然发生 → 提前拦，给精确替代
    if (name === 'glob' || name === 'grep' || name === 'search') {
      const target = absOf(args.path || args.dir || args.cwd || cwd, cwd)
      const pat = String(args.pattern || args.query || '')
      const wide = WIDE_PATTERNS.some((re) => re.test(pat.trim()))
      if (isHuge(target) || (wide && isHuge(absOf(args.path || '', cwd)))) {
        return `【检索前置检查】不要在 ${target} 这类超大目录（含依赖/.git/会话存储，几千个文件）上做 ${name}——实测会 30 秒超时，白烧一轮。\n` +
          `改用精确范围：① path 指到具体子目录（如 ${cwd}/.jarvis/docs 或 ${cwd}/src）② pattern 写具体名（如 "需求规格-*.md"、"*.test.js"）③ 找符号用 grep(path=具体目录, pattern=符号名)。\n` +
          `要看插件自身实现：path=${cwd}/src/host，别扫 /root/.dsh（那是会话与依赖存储）。`
      }
    }
    return undefined
  } catch {
    return undefined // 体检自身出错绝不阻断正常调用
  }
}
