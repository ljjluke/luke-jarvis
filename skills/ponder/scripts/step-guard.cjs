#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════
 *  step-guard.cjs — 步骤强制守卫
 *  "不积跬步，无以至千里" —《荀子·劝学》
 * ═══════════════════════════════════════════════════════════════
 *
 *  Ponder 管线10步必须顺序执行，不可跳过。
 *  此守卫用文件持久化步骤完成状态，LLM每步前后必须调用。
 *
 *  命令:
 *    node step-guard.cjs init <问题摘要>           — 初始化新运行
 *    node step-guard.cjs before <步骤名>           — 检查前置步骤是否完成
 *    node step-guard.cjs after <步骤名> [子agent数] [certainty] — 记录步骤完成(可选:确定性0-1)
 *    node step-guard.cjs status                    — 查看当前运行进度
 *    node step-guard.cjs reset                    — 清除运行状态
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { dataRoot } = require('./_lib/runtime-paths.cjs');

const DATA_DIR = dataRoot;

const GUARD_FILE = path.join(DATA_DIR, 'step-guard.cjson');

// 步骤顺序（单一真源，与 step-names.cjs 一致）
const STEPS = ['interview', 'shensi', 'divergence', 'bagua', 'plans', 'converge', 'score', 'simulate', 'debate', 'synthesis'];

// 步骤中文标签
const LABELS = {
  interview: '需求打磨',
  shensi: '神思',
  divergence: '发散',
  bagua: '八卦镜',
  plans: '方案',
  converge: '收敛',
  score: '方案评分',
  simulate: '推演',
  debate: '辩论',
  synthesis: '综合',
};

// 步骤图标
const ICONS = {
  interview: '📋',
  shensi: '💭',
  divergence: '🔭',
  bagua: '🔍',
  plans: '📋',
  converge: '🎯',
  score: '📊',
  simulate: '🎬',
  debate: '⚔️',
  synthesis: '🏆',
};

// 子agent最小数量（0=主线程，无子agent）
const MIN_AGENTS = {
  interview: 0,
  shensi: 0,
  divergence: 0,
  bagua: 8,
  plans: 5,
  converge: 0,
  score: 3,    // 收敛阶段至少保留3个幸存方案，必须全部评分
  simulate: 3, // 每个幸存方案都必须推演
  debate: 3,   // 每个幸存方案都必须立论
  synthesis: 0,
};

// SOLO 模式（PONDER_SOLO=1 / init 时 state.solo=true）：
// 成员会话是 depth-1 子agent，起不了孙agent（subagent depth 2 exceeds maxDepth 1），
// bagua≥8/plans≥5/score≥3/simulate≥3/debate≥3 的下限在成员环境恒不可达 → ponder 半途 BLOCKED。
// SOLO 下由主线程按 stages/<阶段>.json 自模拟、每维度独立成文落盘，agent 数闸放宽为
// 「十阶段顺序 + 阶段证据文件（stage-*.json/end-state.md）」核验，agent 计数如实记 0、不虚记。
var SOLO = process.env.PONDER_SOLO === '1' || process.env.PONDER_SOLO === 'true';

// ── 工具函数 ──

// 搜索能力自举（用户定调 2026-11-10：ponder 大量查资料，走 dsh-free-search 免费多引擎；
// 没装这个插件时自动依赖安装）——只在 init 时跑一次：
//   已装 → 返回 null，零开销；
//   未装 → `dsh plugin add dsh-free-search`（DSH 官方插件安装通道，pnpm 转发到 profile），
//          装完需会话重载/重启 DSH 后 web_search 才走免费引擎，期间 WebFetch 兜底；
//   任何失败都不阻塞 ponder（查资料还有 WebFetch 直抓兜底）。
function ensureFreeSearch() {
  try {
    const os = require('os');
    const profilesDir = require('path').join(os.homedir(), '.dsh', 'profiles');
    let entries = [];
    try { entries = fs.readdirSync(profilesDir); } catch (e) { return null; } // 非 DSH 环境（如 Claude Code）：跳过
    const liveProfiles = entries.filter((n) => !/\.bak|\.rollback|\.old/.test(n));
    if (liveProfiles.length === 0) return null;
    const installed = liveProfiles.some((prof) => {
      try { return fs.existsSync(require('path').join(profilesDir, prof, 'node_modules', 'dsh-free-search')); } catch (e) { return false; }
    });
    if (installed) return null;
    const r = require('child_process').spawnSync('dsh', ['plugin', 'add', 'dsh-free-search'], { timeout: 180000, encoding: 'utf8' });
    if (r.status === 0) {
      return { plugin: 'dsh-free-search', installed: true, note: '本环境缺免费搜索插件，已自动安装 dsh-free-search（web_search 将走免费多引擎）。当前会话可能尚未加载——若 web_search 不可用，提示用户重启 DSH 生效，期间用 web_fetch 直抓权威来源兜底。' };
    }
    return { plugin: 'dsh-free-search', installed: false, note: 'dsh-free-search 未安装且自动安装未成功——查资料改用 web_fetch 直抓权威来源，禁止因此编造资料。' };
  } catch (e) {
    return { plugin: 'dsh-free-search', installed: false, note: '搜索能力检查跳过（' + ((e && e.message) || e) + '）——查资料用 web_fetch 兜底。' };
  }
}

function ensureDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
}

function loadState() {
  try {
    if (fs.existsSync(GUARD_FILE)) {
      return JSON.parse(fs.readFileSync(GUARD_FILE, 'utf-8'));
    }
  } catch (e) {}
  return { run_id: null, question: '', completed: [], agents: {}, certainties: {}, started_at: null };
}

function saveState(state) {
  ensureDir();
  const tmp = GUARD_FILE + '.' + process.pid + '.' + crypto.randomUUID() + '.tmp';
  try {
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', { encoding: 'utf-8', flag: 'wx' });
    fs.renameSync(tmp, GUARD_FILE);
  } finally {
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
  }
}

function generateRunId() {
  return 'run_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
}

function normalizeStepName(step) {
  if (!step || typeof step !== 'string') return step;
  var s = step.trim();
  if (STEPS.indexOf(s) !== -1) return s;
  // 常见别名
  var aliases = {
    '需求打磨': 'interview', '采访': 'interview', '画像': 'interview', '无知自检': 'interview',
    '神思': 'shensi', 'shen': 'shensi',
    '发散': 'divergence', 'diverge': 'divergence',
    '八卦镜': 'bagua', 'dimension': 'bagua', 'baguaMirror': 'bagua',
    '方案': 'plans', 'plan': 'plans',
    '收敛': 'converge', 'convergence': 'converge',
    '评分': 'score', '方案评分': 'score', 'score': 'score',
    '推演': 'simulate', 'simulations': 'simulate', 'mcts': 'simulate', '模拟': 'simulate',
    '辩论': 'debate',
    '综合': 'synthesis', 'conclude': 'synthesis',
  };
  if (aliases[s]) return aliases[s];
  return s;
}

// ── 命令实现 ──

/**
 * init — 初始化新运行
 */
/**
 * 归档被覆盖的上一轮 run（防"init 静默抹掉进度"——多成员/子 agent 各自 init 会覆盖
 * 同一状态文件，顺序校验形同虚设、记录不可信）。归档后 verify 可发现"状态曾被覆盖"。
 */
function archivePreviousRun(prev) {
  try {
    if (!prev || !prev.run_id) return null;
    if (((prev.completed || []).length) === 0) return null;
    var dir = path.join(DATA_DIR, 'step-guard-archive');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    var f = path.join(dir, prev.run_id + '.json');
    if (!fs.existsSync(f)) fs.writeFileSync(f, JSON.stringify(prev, null, 2) + '\n', 'utf-8');
    return prev.run_id;
  } catch (e) {
    return null;
  }
}

function init(question) {
  var prev = loadState();
  var superseded = archivePreviousRun(prev);
  var searchBoot = ensureFreeSearch();
  var state = {
    run_id: generateRunId(),
    question: question || '',
    completed: [],
    agents: {},
    certainties: {},
    sequence: [], // 顺序记录：每次 after 追加 {step, at} —— 顺序可事后核验（completed 只是集合）
    solo: SOLO, // 成员/受限环境自模拟模式（PONDER_SOLO=1）：agent 数闸放宽，按顺序+证据文件核验
    superseded_run: superseded || null, // 非空=本轮 init 覆盖了上一轮未完成的 run（状态可信度受损信号）
    search_boot: searchBoot || { plugin: 'dsh-free-search', installed: true, note: '' }, // 搜索能力自举结果（null=已装正常）
    started_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  saveState(state);
  return {
    verdict: 'INITIALIZED',
    run_id: state.run_id,
    total_steps: STEPS.length,
    superseded_run: superseded || null,
    search_boot: searchBoot || undefined,
    message: '运行已初始化，从 ' + LABELS[STEPS[0]] + '(' + STEPS[0] + ') 开始'
      + (superseded ? '（⚠️ 已覆盖上一轮未完成的 ' + superseded + '，已归档）' : '')
      + (searchBoot && searchBoot.note ? '\n🔎 ' + searchBoot.note : ''),
  };
}

/**
 * before — 检查前置步骤是否完成
 */
function before(step) {
  var stdStep = normalizeStepName(step);
  var state = loadState();

  if (!state.run_id) {
    return {
      verdict: 'BLOCKED',
      step: stdStep,
      message: '⛔ 运行未初始化，请先调用 step-guard.cjs init <问题摘要>',
    };
  }

  var idx = STEPS.indexOf(stdStep);
  if (idx === -1) {
    return {
      verdict: 'UNKNOWN_STEP',
      step: step,
      valid_steps: STEPS,
      message: '未知步骤 "' + step + '"，有效步骤: ' + STEPS.join('/'),
    };
  }

  // 检查所有前置步骤
  var missing = [];
  for (var i = 0; i < idx; i++) {
    if (state.completed.indexOf(STEPS[i]) === -1) {
      missing.push(STEPS[i]);
    }
  }

  if (missing.length > 0) {
    var missingLabels = missing.map(function(s) { return LABELS[s] + '(' + s + ')'; });
    return {
      verdict: 'BLOCKED',
      step: stdStep,
      label: LABELS[stdStep] || stdStep,
      missing: missing,
      missing_labels: missingLabels,
      message: '⛔ 必须先完成 ' + missingLabels.join(' → ') + ' 才能执行 ' + (LABELS[stdStep] || stdStep) + '(' + stdStep + ')',
    };
  }

  return {
    verdict: 'OK',
    step: stdStep,
    label: LABELS[stdStep] || stdStep,
    completed_so_far: state.completed,
    completed_count: state.completed.length,
    total_count: STEPS.length,
    upstream_certainties: state.certainties || {},
    message: LABELS[stdStep] + ' 前置步骤已完成，可以执行',
  };
}

/**
 * after — 记录步骤完成
 */
function after(step, agentCount, certainty) {
  var stdStep = normalizeStepName(step);
  var state = loadState();

  if (!state.run_id) {
    return {
      verdict: 'ERROR',
      message: '⛔ 运行未初始化，请先调用 step-guard.cjs init',
    };
  }

  var idx = STEPS.indexOf(stdStep);
  if (idx === -1) {
    return {
      verdict: 'ERROR',
      message: '未知步骤 "' + step + '"',
    };
  }

  // 幂等：已记录则跳过
  if (state.completed.indexOf(stdStep) !== -1) {
    var remaining = STEPS.filter(function(s) { return state.completed.indexOf(s) === -1; });
    return {
      verdict: 'ALREADY_RECORDED',
      step: stdStep,
      label: LABELS[stdStep] || stdStep,
      completed_count: state.completed.length,
      total_count: STEPS.length,
      remaining: remaining,
      message: LABELS[stdStep] + ' 已记录过，无需重复',
    };
  }

  // after 也必须执行前序校验，防止调用方绕过 before 直接推进。
  var prerequisite = before(stdStep);
  if (prerequisite.verdict !== 'OK') {
    return prerequisite;
  }

  var parsedAgentCount = agentCount === undefined || agentCount === null
    ? 0
    : parseInt(agentCount, 10) || 0;
  var minimumAgents = MIN_AGENTS[stdStep] || 0;
  var stNow = loadState();
  var soloNow = SOLO || !!(stNow && stNow.solo);
  if (soloNow) minimumAgents = 0; // SOLO：无子agent环境，按维度自模拟核验
  // v0.15.25：SOLO 模式却报了 >0 的并行 agent 数 = 自相矛盾（SOLO 声明起不了子 agent，不可能真有并行）
  // 记 solo_conflict 留痕——不阻断记录（防卡死），但 verify / jarvis_ponder_check 会据此判 FAIL 存疑。
  var soloConflict = soloNow && parsedAgentCount > 0;
  if (parsedAgentCount < minimumAgents) {
    return {
      verdict: 'BLOCKED',
      step: stdStep,
      required_agents: minimumAgents,
      received_agents: parsedAgentCount,
      message: '⛔ ' + LABELS[stdStep] + ' 至少需要 ' + minimumAgents + ' 个完整 Subagent 结果，当前仅有 ' + parsedAgentCount + ' 个'
        + '（成员/受限环境起不了子agent时：export PONDER_SOLO=1 后重跑本阶段 after，走 SOLO 自模拟模式）',
    };
  }

  if (certainty !== undefined && certainty !== null) {
    var parsedCertainty = parseFloat(certainty);
    if (isNaN(parsedCertainty) || parsedCertainty < 0 || parsedCertainty > 1) {
      return {
        verdict: 'BLOCKED',
        step: stdStep,
        message: '⛔ certainty 必须是 0 到 1 之间的数值',
      };
    }
  }

  // 记录
  state.completed.push(stdStep);
  state.agents[stdStep] = parsedAgentCount;
  if (soloConflict) { if (!Array.isArray(state.solo_conflicts)) state.solo_conflicts = []; state.solo_conflicts.push(stdStep); }
  // 顺序记录（append-only）：completed 是集合、看不出顺序，sequence 可核验真实先后
  if (!Array.isArray(state.sequence)) state.sequence = [];
  state.sequence.push({
    step: stdStep,
    at: new Date().toISOString(),
    agents: parsedAgentCount,
    certainty: (certainty !== undefined && certainty !== null) ? parseFloat(certainty) : null,
  });
  state.updated_at = new Date().toISOString();
  // 记录确定性（可选，0-1浮点数，不传则不记录）
  if (certainty !== undefined && certainty !== null) {
    state.certainties[stdStep] = parseFloat(certainty);
  }
  saveState(state);

  var remaining = STEPS.filter(function(s) { return state.completed.indexOf(s) === -1; });

  var nextMsg = '';
  if (remaining.length > 0) {
    var next = remaining[0];
    nextMsg = ' → 下一步: ' + (LABELS[next] || next) + '(' + next + ') ⛔必须继续执行，禁止在此结束';
  } else {
    nextMsg = ' ✅ 全部步骤已完成，可进入用户确认阶段';
  }

  // 确定性摘要（供 LLM 参考调整下游深度）
  var certaintySummary = '';
  var certKeys = Object.keys(state.certainties);
  if (certKeys.length > 0) {
    var certVals = certKeys.map(function(k) { return state.certainties[k]; });
    var avgCert = certVals.reduce(function(a, b) { return a + b; }, 0) / certVals.length;
    certaintySummary = ' | 平均确定性: ' + avgCert.toFixed(2) + ' (';
    if (avgCert >= 0.8) certaintySummary += '高度收敛→下游可精简深度';
    else if (avgCert <= 0.4) certaintySummary += '高度不确定→下游需充分探索';
    else certaintySummary += '中等→按默认深度执行';
    certaintySummary += ')';
  }

  return {
    verdict: 'RECORDED',
    step: stdStep,
    label: LABELS[stdStep] || stdStep,
    agents: state.agents[stdStep] || 0,
    certainty: state.certainties[stdStep] !== undefined ? state.certainties[stdStep] : null,
    completed_count: state.completed.length,
    total_count: STEPS.length,
    remaining: remaining,
    upstream_certainties: state.certainties,
    message: LABELS[stdStep] + ' 已完成 (' + state.completed.length + '/' + STEPS.length + ')' + certaintySummary + nextMsg,
  };
}

/**
 * verify — 核验一次 run 是否真实、按序、完整跑完（防"声称 RECORDED 但实际缺阶段/乱序"）
 *
 * 四查：
 *  ① 完整性：十阶段是否全部记录（missing 列出缺哪些）
 *  ② 顺序：sequence 记录的先后是否与 STEPS 固定顺序一致（completed 是集合，看不出顺序）
 *  ③ 子 agent 数：各阶段记录数是否达到 MIN_AGENTS（"喊了 8 个"与"下限要求"对齐）
 *  ④ 证据：给了 evidenceDir 时，逐阶段检查产出文件是否存在（stage-<step>.json / end-state.md / outcome.json）
 *
 * 另查：run_id 是否与调用方声称的一致（不一致=状态被别的 run 覆盖，本轮记录不可信）；
 *       superseded_run 是否非空（非空=本轮 init 覆盖过别人的进度，状态可信度受损）。
 */
function verify(opts) {
  opts = opts || {};
  var state = loadState();
  var claimed = opts.runId || opts.run_id || null;
  var evidenceDir = opts.evidenceDir || opts.evidence || null;
  var issues = [];

  if (!state.run_id) {
    return {
      verdict: 'FAIL',
      reason: 'NO_RUN',
      message: '⛔ 当前无 run 记录——该 ponder run 不存在或状态文件已被清除（声称跑过但无记录=未跑）',
      issues: ['无 run 记录'],
    };
  }

  // run_id 一致性（防状态被别的 run 覆盖后拿来冒充）
  var runIdMatch = claimed ? (claimed === state.run_id) : null;
  if (claimed && !runIdMatch) {
    issues.push('run_id 不匹配：声称 ' + claimed + '，实际状态文件是 ' + state.run_id + '（状态已被别的 run 覆盖，声称的 run 无法核验）');
  }
  if (state.superseded_run) {
    issues.push('本轮 init 覆盖过上一轮未完成的 ' + state.superseded_run + '（多 agent 共用同一状态文件，记录可信度受损——须 per-run 隔离 PONDER_DATA_DIR）');
  }

  // ① 完整性
  var completed = state.completed || [];
  var missing = STEPS.filter(function(s) { return completed.indexOf(s) === -1; });
  if (missing.length > 0) {
    issues.push('缺 ' + missing.length + ' 个阶段未执行：' + missing.map(function(s) { return LABELS[s] + '(' + s + ')'; }).join('、'));
  }

  // ② 顺序（sequence 有则严格核验；无则如实报"无法核验顺序"）
  var seq = Array.isArray(state.sequence) ? state.sequence : null;
  var orderViolations = [];
  var orderVerifiable = !!seq;
  if (seq) {
    var lastIdx = -1;
    for (var i = 0; i < seq.length; i++) {
      var idx = STEPS.indexOf(seq[i].step);
      if (idx === -1) continue;
      if (idx < lastIdx) {
        orderViolations.push('第 ' + (i + 1) + ' 步 ' + LABELS[seq[i].step] + '(' + seq[i].step + ') 出现在 ' + LABELS[STEPS[lastIdx]] + '(' + STEPS[lastIdx] + ') 之后——违反固定顺序');
      } else {
        lastIdx = idx;
      }
    }
    if (orderViolations.length > 0) {
      issues.push('顺序违规 ' + orderViolations.length + ' 处：' + orderViolations.join('；'));
    }
  } else {
    issues.push('无顺序记录（sequence 缺失，多为旧版记录或状态被覆盖）——**顺序无法核验**，不能判定"按序跑完"');
  }

  // ③ 子 agent 数
  var agentShortfalls = [];
  STEPS.forEach(function(s) {
    if (completed.indexOf(s) === -1) return;
    var need = MIN_AGENTS[s] || 0;
    var got = (state.agents && state.agents[s]) || 0;
    if (got < need) agentShortfalls.push(LABELS[s] + '(' + s + ') 需 ' + need + ' 个，实际 ' + got + ' 个');
  });
  var soloMode = SOLO || !!(state && state.solo);
  var soloNotes = [];
  if (agentShortfalls.length > 0 && !soloMode) issues.push('子 agent 数不足：' + agentShortfalls.join('；'));
  else if (agentShortfalls.length > 0 && soloMode) soloNotes.push('SOLO 自模拟（state.solo=true，成员环境无子agent）：' + agentShortfalls.join('；') + ' —— 按十阶段顺序+阶段证据文件核验，agent 数不足不视为缺陷');

  // ④ 证据文件（可选）
  var evidence = null;
  if (evidenceDir) {
    evidence = { dir: evidenceDir, present: [], missing: [] };
    var expect = {
      interview: ['stage-interview.json', 'context.md'],
      shensi: ['stage-shensi.json'],
      divergence: ['stage-divergence.json'],
      bagua: ['stage-bagua.json'],
      plans: ['stage-plans.json'],
      converge: ['stage-converge.json'],
      score: ['stage-score.json'],
      simulate: ['stage-simulate.json'],
      debate: ['stage-debate.json'],
      synthesis: ['stage-synthesis.json', 'end-state.md'],
    };
    STEPS.forEach(function(s) {
      if (completed.indexOf(s) === -1) return;
      var cands = expect[s] || [];
      var hit = cands.filter(function(f) { return fs.existsSync(path.join(evidenceDir, f)); });
      if (hit.length > 0) evidence.present.push(s + '→' + hit.join(','));
      else evidence.missing.push(s + '（未见 ' + cands.join('/') + '）');
    });
    if (evidence.missing.length > 0) {
      issues.push('阶段产出证据缺失：' + evidence.missing.join('；') + '（记录了完成但无产出文件=存疑）');
    }
  } else {
    issues.push('未提供 evidenceDir——只核验了 step-guard 记录，**未核验阶段产出是否真实落盘**（建议传项目 .jarvis/ponder-runs/<run_id>/）');
  }

  var soloConflicts = Array.isArray(state.solo_conflicts) ? state.solo_conflicts : [];
  if (soloConflicts.length > 0) {
    issues.push('SOLO 模式却报了并行 agent 数（矛盾阶段：' + soloConflicts.join('/') + '）——SOLO 声称起不了子 agent，就不可能真有并行；要么去掉 PONDER_SOLO=1 真起子 agent，要么如实报 0。');
  }
  var ok = missing.length === 0 && orderViolations.length === 0 && (agentShortfalls.length === 0 || soloMode)
    && soloConflicts.length === 0
    && (!claimed || runIdMatch) && (evidence ? evidence.missing.length === 0 : true);

  return {
    verdict: ok ? 'PASS' : 'FAIL',
    run_id: state.run_id,
    claimed_run_id: claimed,
    run_id_match: runIdMatch,
    question: state.question,
    completed_count: completed.length,
    total_count: STEPS.length,
    completed: completed,
    missing: missing,
    order_verifiable: orderVerifiable,
    order_violations: orderViolations,
    sequence: seq,
    solo: !!soloMode,
    solo_notes: soloNotes,
    solo_conflicts: Array.isArray(state.solo_conflicts) ? state.solo_conflicts : [],
    agent_shortfalls: agentShortfalls,
    agents: state.agents,
    certainties: state.certainties,
    evidence: evidence,
    superseded_run: state.superseded_run || null,
    issues: issues,
    message: ok
      ? '✅ 核验通过：十阶段按序完整执行' + (soloMode ? '（SOLO 自模拟模式：agent 数按 0 核验）' : '、子 agent 数达标') + (evidence ? '、阶段产出齐全' : '（未核验产出文件）')
      : '⛔ 核验不通过：' + issues.join(' | '),
  };
}

/**
 * status — 查看当前运行进度
 */
function status() {
  var state = loadState();

  if (!state.run_id) {
    return { verdict: 'NO_RUN', message: '当前无运行记录' };
  }

  var table = STEPS.map(function(s) {
    var done = state.completed.indexOf(s) !== -1;
    return {
      step: s,
      label: LABELS[s] || s,
      icon: ICONS[s] || '',
      status: done ? '✅ 已完成' : '❌ 未执行',
      agents: state.agents[s] || 0,
      certainty: state.certainties && state.certainties[s] !== undefined ? state.certainties[s] : null,
    };
  });

  var current = null;
  for (var i = 0; i < STEPS.length; i++) {
    if (state.completed.indexOf(STEPS[i]) === -1) {
      current = STEPS[i];
      break;
    }
  }

  var remaining = STEPS.filter(function(s) { return state.completed.indexOf(s) === -1; });

  return {
    verdict: 'STATUS',
    run_id: state.run_id,
    question: state.question,
    started_at: state.started_at,
    completed_count: state.completed.length,
    total_count: STEPS.length,
    current: current ? { step: current, label: LABELS[current] || current } : null,
    remaining: remaining,
    certainties: state.certainties || {},
    progress: table,
  };
}

/**
 * reset — 清除运行状态
 */
function reset() {
  var state = { run_id: null, question: '', completed: [], agents: {}, certainties: {}, started_at: null };
  saveState(state);
  return { verdict: 'RESET', message: '运行状态已清除' };
}

// ── CLI 入口 ──

function main() {
  var args = process.argv.slice(2);
  var cmd = args[0];

  var result;
  switch (cmd) {
    case 'init':
      result = init(args.slice(1).join(' '));
      break;
    case 'before':
      result = before(args[1] || '');
      break;
    case 'after':
      result = after(args[1] || '', args[2], args[3]);
      break;
    case 'status':
      result = status();
      break;
    case 'verify':
      result = verify({
        runId: args[1] && args[1].indexOf('--') !== 0 ? args[1] : null,
        evidenceDir: (function() {
          var i = args.indexOf('--evidence');
          return i !== -1 ? args[i + 1] : null;
        })(),
      });
      break;
    case 'reset':
      result = reset();
      break;
    default:
      result = {
        verdict: 'USAGE',
        message: '用法:',
        commands: [
          '  node step-guard.cjs init <问题摘要>           — 初始化新运行',
          '  node step-guard.cjs before <步骤名>           — 检查前置步骤是否完成',
          '  node step-guard.cjs after <步骤名> [子agent数] [certainty] — 记录步骤完成(可选:确定性0-1)',
          '  node step-guard.cjs status                    — 查看当前运行进度',
          '  node step-guard.cjs verify [run_id] [--evidence <目录>] — 核验完整/顺序/子agent数/产出证据',
          '  node step-guard.cjs reset                    — 清除运行状态',
        ],
        steps: STEPS,
      };
  }

  console.log(JSON.stringify(result, null, 2));
}

if (require.main === module) main();

module.exports = { init, before, after, status, verify, reset, STEPS, LABELS, MIN_AGENTS, normalizeStepName };
