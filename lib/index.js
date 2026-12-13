// Bot 团队面板：输入框上方点「bot 团队」或「加 bot 成员」，在原生面板里直接加人、换模型、移人，
// 不往聊天框里填字。
// - 加人 / 移人 / 待确认阶段改模型：直接调用 bot 团队插件（AgentTeams）注册的工具。
// - 运行中改模型：走它自己的「暂停 → 切换 → 恢复」接口，用本机引擎的访问凭据，只在点按时执行。
import { randomUUID } from 'node:crypto'
import { appendFile, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const name = 'dsh-go-bot-team'

const DSH_HOME = process.env.DSH_HOME || join(homedir(), '.dsh')
const STATE_DIR = '.agent-teams'
const TICK_MS = 3000
const BUSY_TIMEOUT_MS = 90 * 1000
const CATALOG_TTL_MS = 5 * 60 * 1000
const MAX_OPTIONS = 24
const V1_OPTIONS = 8
const V2_CONTROLS = ['textField', 'select', 'form']
const API = '/plugins/dsh-agent-teams'
const FOLLOW = '__captain__'
const NONE = '__none__'
const EFFORT_DEFAULT = '__default__'
const NAME_MAX = 40
const ROLE_MAX = 40
const DUTY_MAX = 120
const PLUGIN_DIR = dirname(fileURLToPath(import.meta.url))
const DEBUG_LOG = join(PLUGIN_DIR, '..', 'debug.log')

/** Support log: one line per step, capped so it can never grow without bound. */
async function dbg(event, detail) {
  try {
    const size = await stat(DEBUG_LOG).then((info) => info.size).catch(() => 0)
    const line = `${new Date().toISOString()} ${event}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`
    if (size > 256 * 1024) await writeFile(DEBUG_LOG, line)
    else await appendFile(DEBUG_LOG, line)
  } catch {}
}

const WORDS = {
  zh: {
    teamTitle: 'Bot 团队',
    addTitle: '加 bot 成员',
    addShort: '加成员',
    members: '成员',
    tasks: '任务',
    memberColumns: ['成员', '负责', '模型', '状态'],
    taskColumns: ['编号', '任务', '负责', '状态'],
    empty: '当前对话还没有 bot 团队。先在聊天里说清目标，让船长建队。',
    noSession: '请从对话里打开这个面板，才能管理它的团队。',
    switchHead: '调模型',
    pickMember: '给谁换',
    pickModel: '换成什么模型',
    apply: '换模型',
    removeYes: (name) => `移出 ${name}`,
    removeNo: '取消',
    removeIdle: '移出成员',
    nameLabel: '名字',
    modelLabel: '用的模型',
    namePlaceholder: '例如：小李',
    effortLabel: '模型强度',
    routeLabel: '模型与强度',
    switchRouteLabel: '换成什么模型和强度',
    noModels: '还没有可用的模型',
    effortDefault: '模型默认',
    effortNone: '这个模型没有可选的强度档位',
    effortCurrent: (id) => `${id}（当前）`,
    dutyLabel: '负责什么',
    dutyPlaceholder: '例如：这个 bot 成员负责搞设计',
    dutyHint: '用你自己的话写它做什么，不用选类别。这句话会写进它的职责说明，队长和它自己都照着做；花名册里显示的就是开头这一句。',
    oldApp: '当前 App 版本较旧：名字和「负责什么」要在新版本里填。',
    add: '直接添加',
    follow: '跟随队长（不指定）',
    current: '当前',
    noMembers: '团队里还没有成员',
    autoName: '成员',
    addHint: '点「直接添加」后引擎直接加人，不会往聊天框里填字。',
    switchHint: '运行中换模型会先暂停团队、换好再自动恢复，正在跑的成员会停一下。',
    effortHint: '强度（点一下就换）',
    modelHint: '换模型（选一下就换）',
    idle: '还没有操作。',
    phase: { staged: '待确认', running: '运行中' },
    halted: '已停止',
    member: { idle: '待命', working: '工作中', removed: '已移除' },
    task: { pending: '待办', claimed: '已认领', in_progress: '进行中', completed: '完成', failed: '失败', cancelled: '取消' },
    busy: '上一个操作还在处理，请稍候。',
    needName: '先填名字',
    needMember: '先选成员',
    needModel: '先选模型',
    noTeam: '当前对话没有 bot 团队',
    noTeamAdd: '这个对话还没有团队，所以加不进去。先点下面的「建团队」，建好再添加成员。',
    createTeam: '建团队',
    creating: '正在建团队…',
    created: (name) => `团队「${name}」已建好，可以加成员了`,
    createdStaged: (name) => `团队「${name}」已建好（待确认）。成员可以继续加，要开工还得确认一次计划。`,
    hasTeam: '这个对话已经有团队了',
    teamTaken: '同名团队已存在，换个名字再试',
    doing: '进行中',
    phaseName: '阶段',
    noDuty: '没写负责什么',
    noMembersHint: '点下面的「加 bot 成员」加一个',
    noTasks: '任务板是空的',
    noTasksHint: '让队长在聊天里派活',
    previewLabel: '将添加',
    previewEmpty: '填好名字和「负责什么」，再点直接添加。',
    loading: '正在读取团队…',
    pickHint: '点成员那一行可以直接给他换模型。',
    captainTitle: '队长',
    captainLabel: '队长',
    captainHere: '这段对话',
    captainElse: (id) => `另一段对话（…${String(id).slice(-6)}）`,
    captainIsHere: '这段对话就是队长。',
    captainIsMember: '这段对话是这个团队的队员，队长在另一段对话里。',
    captainNoTeam: '这段对话还没有团队。',
    captainAction: '这段对话建团队',
    captainRule: '队长是建团队的那段对话，负责派活和汇总；成员都是队员，不能当队长，AgentTeams 也没有换队长的操作。想让别的对话当队长，就在那段对话里建团队。',
    noCaptain: '队长会话没打开，先回到建队的那段对话',
    noPlugin: 'bot 团队插件没有装好',
    noWeb: '这台主机没有网页服务，不能换模型',
    memberGone: '这个成员已经不在团队里了',
    sameModel: '它已经在用这个模型和强度了',
    teamHalted: '团队已停止，先恢复再换模型',
    adding: '正在添加成员…',
    added: (name, route) => `已添加 ${name}（${route}）`,
    switching: '正在暂停团队并切换模型…',
    switched: (name, route) => `已把 ${name} 换成 ${route}，团队已恢复`,
    switchedStaged: (name, route) => `已把 ${name} 的模型改成 ${route}`,
    switchedEffort: (name, effort) => `已把 ${name} 的强度换成 ${effort}，团队已恢复`,
    switchedEffortStaged: (name, effort) => `已把 ${name} 的强度换成 ${effort}`,
    resumeFailed: (name, route) => `${name} 已换成 ${route}，但团队没恢复成功，请到网页控制台点恢复`,
    removing: '正在移出成员…',
    removed: (name) => `已移出 ${name}`,
    renameLabel: '改名字',
    renamePlaceholder: '新名字',
    renaming: '正在改名字…',
    renamed: (oldName, newName) => `已把 ${oldName} 改成 ${newName}`,
    renameSame: '新名字和原来一样',
    renameTaken: '这个名字已经有成员在用了',
    failed: (what, why) => `${what}失败：${why}`,
    what: { add: '添加', switch: '换模型', remove: '移出', create: '建团队', rename: '改名字' },
  },
  en: {
    teamTitle: 'Bot team',
    addTitle: 'Add bot',
    addShort: 'Add',
    members: 'Members',
    tasks: 'Tasks',
    memberColumns: ['Member', 'Duty', 'Model', 'Status'],
    taskColumns: ['Id', 'Task', 'Owner', 'Status'],
    empty: 'This chat has no bot team yet. Describe the goal first so the captain creates one.',
    noSession: 'Open this panel from a chat to manage its team.',
    switchHead: 'Change model',
    pickMember: 'Member',
    pickModel: 'New model',
    apply: 'Change model',
    removeYes: (name) => `Remove ${name}`,
    removeNo: 'Cancel',
    removeIdle: 'Remove a member',
    nameLabel: 'Name',
    modelLabel: 'Model',
    namePlaceholder: 'e.g. Lee',
    effortLabel: 'Reasoning effort',
    routeLabel: 'Model and effort',
    switchRouteLabel: 'New model and effort',
    noModels: 'No model available yet',
    effortDefault: 'Model default',
    effortNone: 'No effort levels to choose for this model',
    effortCurrent: (id) => `${id} (current)`,
    dutyLabel: 'What it does',
    dutyPlaceholder: 'e.g. This bot member handles design',
    dutyHint: 'Describe it in your own words; no category to pick. It becomes the member instructions, and its opening words are the roster label.',
    oldApp: 'This App version is too old for the name and duty fields.',
    add: 'Add now',
    follow: "Captain's model",
    current: 'current',
    noMembers: 'No members yet',
    autoName: 'Member',
    addHint: 'Tapping Add now adds the member in the engine; nothing is typed into the chat.',
    switchHint: 'Changing a model pauses the team, switches, then resumes it.',
    effortHint: 'Effort (one tap applies)',
    modelHint: 'Model (picking one applies)',
    idle: 'Nothing done yet.',
    phase: { staged: 'staged', running: 'running' },
    halted: 'halted',
    member: { idle: 'idle', working: 'working', removed: 'removed' },
    task: { pending: 'pending', claimed: 'claimed', in_progress: 'in progress', completed: 'done', failed: 'failed', cancelled: 'cancelled' },
    busy: 'The previous action is still running.',
    needName: 'Enter a name first',
    needMember: 'Pick a member first',
    needModel: 'Pick a model first',
    noTeam: 'This chat has no bot team',
    noTeamAdd: 'This chat has no team yet, so there is nowhere to add a member. Tap "Create team" below first.',
    createTeam: 'Create team',
    creating: 'Creating the team…',
    created: (name) => `Team "${name}" is ready — you can add members now`,
    createdStaged: (name) => `Team "${name}" is ready but staged. Keep adding members; it starts once the plan is approved.`,
    hasTeam: 'This chat already has a team',
    teamTaken: 'That team name is taken; try another',
    doing: 'Active',
    phaseName: 'Phase',
    noDuty: 'no duty written',
    noMembersHint: 'Tap "Add bot" below',
    noTasks: 'No tasks yet',
    noTasksHint: 'Ask the captain in chat to hand out work',
    previewLabel: 'Will add',
    previewEmpty: 'Fill in the name and what it does, then tap Add.',
    loading: 'Reading the team…',
    pickHint: 'Tap a member row to switch its model.',
    captainTitle: 'Captain',
    captainLabel: 'Captain',
    captainHere: 'this chat',
    captainElse: (id) => `another chat (…${String(id).slice(-6)})`,
    captainIsHere: 'This chat is the captain.',
    captainIsMember: 'This chat is a member; the captain is another chat.',
    captainNoTeam: 'This chat has no team yet.',
    captainAction: 'Create a team here',
    captainRule: 'The captain is the chat that created the team and hands out the work. Members are never captains and AgentTeams has no way to hand captaincy over. To make another chat the captain, create the team there.',
    noCaptain: 'The captain chat is not open',
    noPlugin: 'The bot team plugin is not installed',
    noWeb: 'This host has no web server, so models cannot be changed',
    memberGone: 'That member is no longer in the team',
    sameModel: 'It already uses this model and effort',
    teamHalted: 'The team is halted; resume it first',
    adding: 'Adding the member…',
    added: (name, route) => `Added ${name} (${route})`,
    switching: 'Pausing the team and switching the model…',
    switched: (name, route) => `${name} now uses ${route}; the team is running again`,
    switchedStaged: (name, route) => `${name} now uses ${route}`,
    switchedEffort: (name, effort) => `Set ${name} to ${effort} reasoning; the team is running again`,
    switchedEffortStaged: (name, effort) => `Set ${name} to ${effort} reasoning`,
    resumeFailed: (name, route) => `${name} now uses ${route}, but the team did not resume; resume it in the web console`,
    removing: 'Removing the member…',
    removed: (name) => `Removed ${name}`,
    renameLabel: 'Rename',
    renamePlaceholder: 'New name',
    renaming: 'Renaming…',
    renamed: (oldName, newName) => `Renamed ${oldName} to ${newName}`,
    renameSame: 'The new name is the same',
    renameTaken: 'Another member already uses this name',
    failed: (what, why) => `${what} failed: ${why}`,
    what: { add: 'Adding', switch: 'Changing the model', remove: 'Removing', create: 'Creating the team', rename: 'Renaming' },
  },
}

const lang = (locale) => (String(locale ?? '').startsWith('en') ? 'en' : 'zh')
const isV2 = (caps) => Array.isArray(caps?.components) && V2_CONTROLS.every((type) => caps.components.includes(type))
const text = (value, fallback = '—') => (typeof value === 'string' && value !== '' ? value : fallback)
const why = (error) => (error instanceof Error ? error.message : String(error))
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms).unref?.() })
const activeMembers = (team) => (Array.isArray(team?.members) ? team.members : []).filter((member) => member?.status !== 'removed')
const routeOf = (member) => ({ provider: member.activeProvider ?? member.provider, model: member.activeModel ?? member.model })
const routeLabel = (route) => `${text(route.provider)}/${text(route.model)}`
const effortOf = (member) => {
  if (typeof member?.activeReasoningEffort === 'string' && member.activeReasoningEffort !== '') return member.activeReasoningEffort
  return typeof member?.reasoningEffort === 'string' ? member.reasoningEffort : ''
}

function parseRoute(value) {
  if (typeof value !== 'string') return undefined
  const parts = value.split('|')
  if (parts.length < 2 || parts[0] === '' || parts[1] === '') return undefined
  return { provider: parts[0], model: parts[1], effort: parts.length > 2 && parts[2] !== '' ? parts[2] : undefined }
}

/** Reads one form value out of whatever shape the app sent with the action. */
function pickValue(value, field) {
  if (typeof value === 'string') return value
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  const direct = value[field] ?? value[`data.${field}`]
  if (typeof direct === 'string') return direct
  if (typeof value.value === 'string') return value.value
  for (const nested of [value.data, value.values, value.fields, value.form, value.args, value.bindings]) {
    if (nested !== null && typeof nested === 'object' && !Array.isArray(nested)) {
      const found = pickValue(nested, field)
      if (found !== undefined) return found
    }
  }
  return undefined
}

async function workspaceOf(sessionId) {
  try {
    const raw = await readFile(join(DSH_HOME, 'storages', 'session_projcache', 'sessions', `${sessionId}.json`), 'utf8')
    const cwd = JSON.parse(raw)?.record?.identity?.cwd
    if (typeof cwd === 'string' && cwd !== '') return cwd
  } catch {}
  return undefined
}

/** The team this chat leads (or belongs to), read from disk. */
async function findTeam(ctx, sessionId) {
  if (typeof sessionId !== 'string' || sessionId === '') return undefined
  const roots = []
  const add = (path) => { if (typeof path === 'string' && path !== '' && !roots.includes(path)) roots.push(path) }
  add(await workspaceOf(sessionId))
  try {
    for (const workspace of ctx.get('workspaceRegistry')?.list() ?? []) add(workspace?.path)
  } catch {}
  add('/root/workspace')
  add(process.cwd())
  let memberTeam
  for (const root of roots) {
    let ids
    try {
      ids = await readdir(join(root, STATE_DIR))
    } catch {
      continue
    }
    for (const id of ids) {
      let team
      try {
        team = JSON.parse(await readFile(join(root, STATE_DIR, id, 'team.json'), 'utf8'))
      } catch {
        continue
      }
      if (team?.captainSessionId === sessionId) return { team, workspace: root }
      if (memberTeam === undefined && Array.isArray(team?.members) && team.members.some((member) => member?.id === sessionId)) memberTeam = { team, workspace: root }
    }
  }
  return memberTeam
}

/** Reasoning efforts one model advertises, as `{ id, name }`; empty when it has none. */
async function effortsOf(llm, provider, model) {
  if (typeof llm?.resolveModelInfo !== 'function') return []
  try {
    const info = await Promise.race([llm.resolveModelInfo(provider, model), sleep(3000).then(() => { throw new Error('timeout') })])
    const list = Array.isArray(info?.reasoning?.efforts) ? info.reasoning.efforts : []
    return list
      .filter((effort) => typeof effort?.id === 'string' && effort.id !== '' && !String(effort.id).includes('|') && String(effort.id) !== EFFORT_DEFAULT)
      .map((effort) => ({ id: String(effort.id), name: text(effort.name, String(effort.id)) }))
  } catch {
    return []
  }
}

/** Models this host can serve, as `provider|model` values, each with its effort levels. */
async function loadCatalog(ctx) {
  const llm = ctx.get('llm')
  if (typeof llm?.listProviders !== 'function') return []
  const list = []
  for (const provider of llm.listProviders()) {
    let models
    try {
      models = await Promise.race([llm.listModels(provider.id), sleep(8000).then(() => { throw new Error('timeout') })])
    } catch {
      continue
    }
    const id = String(provider.id)
    const usable = (models ?? [])
      .map((model) => ({ model, modelId: String(model.id) }))
      .filter(({ modelId }) => !id.includes('|') && !modelId.includes('|'))
    const efforts = await Promise.all(usable.map(({ modelId }) => effortsOf(llm, id, modelId)))
    usable.forEach(({ model, modelId }, index) => {
      list.push({ value: `${id}|${modelId}`, modelName: text(model.name, modelId), label: `${text(model.name, modelId)} · ${text(provider.name, id)}`, efforts: efforts[index] })
    })
  }
  return list
}

async function captainOf(ctx, sessionId) {
  if (typeof sessionId !== 'string' || sessionId === '') {
    await dbg('captain-no-session', { sessionId: String(sessionId) })
    return undefined
  }
  const agents = ctx.get('agents')
  const live = agents?.get(sessionId)
  if (live !== undefined) return live
  const controller = ctx.get('sessionController')
  const owner = typeof controller?.resolveAgent === 'function' ? controller : controller?.agents?.resolveAgent ? controller.agents : controller?.commands?.resolveAgent ? controller.commands : undefined
  if (owner === undefined) {
    await dbg('captain-no-controller', { sessionId, hasAgents: agents !== undefined, controllerKeys: controller === undefined ? null : Object.keys(controller).slice(0, 12) })
    return undefined
  }
  try {
    const raw = await owner.resolveAgent(sessionId)
    if (raw !== null && typeof raw === 'object' && 'error' in raw && raw.error !== undefined) {
      await dbg('captain-resolve-error', { sessionId, error: String(raw.error?.message ?? raw.error) })
      return undefined
    }
    if (raw !== null && typeof raw === 'object' && 'agent' in raw) return raw.agent
    if (raw !== null && typeof raw === 'object' && raw.id === sessionId) return raw
    await dbg('captain-resolve-shape', { sessionId, keys: raw !== null && typeof raw === 'object' ? Object.keys(raw).slice(0, 12) : typeof raw })
  } catch (error) {
    await dbg('captain-resolve-threw', { sessionId, message: String(error?.message ?? error) })
  }
  return agents?.get(sessionId)
}

async function callTeamTool(ctx, captain, name, args) {
  const definition = ctx.get('tools')?.get(name, captain)
  if (typeof definition?.execute !== 'function') throw new Error(WORDS.zh.noPlugin)
  return definition.execute(args, { agent: captain, signal: new AbortController().signal })
}

/** One authenticated call to the bot team plugin's own control routes. */
async function teamApi(ctx, path, body) {
  const connection = ctx.get('connection')
  const server = ctx.get('webServer') ?? ctx.get('httpServer')
  if (typeof connection?.authenticatedUrl !== 'function' || typeof server?.getOrigin !== 'function') throw new Error(WORDS.zh.noWeb)
  const origin = server.getOrigin()
  const auth = await fetch(connection.authenticatedUrl(`${origin}/`), { redirect: 'manual' })
  const cookie = auth.headers.getSetCookie().map((entry) => entry.split(';', 1)[0]).filter(Boolean).join('; ')
  if (cookie === '') throw new Error(`${WORDS.zh.noWeb}（${auth.status}）`)
  const response = await fetch(`${origin}${API}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) })
  const raw = await response.text()
  let json = {}
  try {
    json = raw === '' ? {} : JSON.parse(raw)
  } catch {}
  if (!response.ok) throw new Error(typeof json.error === 'string' ? json.error : `HTTP ${response.status}`)
  return json
}

const states = new Map()

function stateOf(scope) {
  const key = scope.sessionId ?? '∅'
  let state = states.get(key)
  if (state === undefined) {
    state = { scope, lang: 'zh', v2: false, draft: { newName: '', newDuty: '', newModel: FOLLOW, newEffort: EFFORT_DEFAULT, targetMember: '', targetModel: '', renameName: '' }, notice: { text: '', tone: 'muted' }, busy: false, team: undefined, catalog: { at: 0, list: [] }, emits: new Map(), loaded: false }
    states.set(key, state)
  }
  state.scope = scope
  return state
}

/** Model choices for one dropdown; the reasoning effort is its own row of buttons. */
function modelOptions(state, selected, withFollow) {
  const t = WORDS[state.lang]
  const options = []
  const push = (label, value) => { if (options.length < MAX_OPTIONS) options.push({ label, value }) }
  if (withFollow) push(t.follow, FOLLOW)
  const list = state.catalog.list.slice()
  const route = parseRoute(selected)
  const current = route === undefined ? undefined : list.find((item) => item.value === `${route.provider}|${route.model}`)
  if (route !== undefined && current === undefined) push(`${route.model}（${t.current}）`, `${route.provider}|${route.model}`)
  if (current !== undefined) push(`${current.label}（${t.current}）`, current.value)
  for (const item of list) if (item !== current) push(item.label, item.value)
  if (options.length === 0) push(t.noModels, NONE)
  return options
}

/** The effort buttons for one picked model: its default first, then the levels it advertises. */
function effortChoices(state, modelValue, selected) {
  const t = WORDS[state.lang]
  const route = parseRoute(modelValue)
  const item = route === undefined ? undefined : state.catalog.list.find((entry) => entry.value === `${route.provider}|${route.model}`)
  const choices = [{ label: t.effortDefault, value: EFFORT_DEFAULT }]
  for (const effort of (item?.efforts ?? []).slice(0, 7)) choices.push({ label: effort.name, value: effort.id })
  const chosen = typeof selected === 'string' ? selected : ''
  if (chosen !== '' && chosen !== EFFORT_DEFAULT && !choices.some((choice) => choice.value === chosen)) choices.push({ label: t.effortCurrent(chosen), value: chosen })
  return choices
}

/** Slider position (0 = default, 1..N = levels) → effort id for the add form. */
function addEffortAt(state, position) {
  const route = parseRoute(state.draft.newModel)
  const item = route === undefined ? undefined : state.catalog.list.find((entry) => entry.value === `${route.provider}|${route.model}`)
  const levels = (item?.efforts ?? []).slice(0, 7)
  if (position <= 0) return EFFORT_DEFAULT
  if (position <= levels.length) return levels[position - 1].id
  // The extra slot at the end is the current, unlisted effort: keep it.
  return state.draft.newEffort
}

/** Slider position → effort id for the selected member. */
function memberEffortAt(state, member, position) {
  const route = routeOf(member)
  const item = state.catalog.list.find((entry) => entry.value === `${route.provider}|${route.model}`)
  const levels = (item?.efforts ?? []).slice(0, 7)
  if (position <= 0) return EFFORT_DEFAULT
  if (position <= levels.length) return levels[position - 1].id
  return effortOf(member)
}

/** The one-line summary of what the add form is about to create. */
function addPreviewOf(state) {
  const t = WORDS[state.lang]
  const parts = [state.draft.newName.trim(), state.draft.newDuty.trim()].filter((part) => part !== '')
  const route = parseRoute(state.draft.newModel)
  if (route !== undefined) {
    const item = state.catalog.list.find((entry) => entry.value === `${route.provider}|${route.model}`)
    const name = item?.modelName ?? route.model
    const effort = state.draft.newEffort
    parts.push(effort === EFFORT_DEFAULT || effort === '' ? name : `${name} · ${(item?.efforts ?? []).find((entry) => entry.id === effort)?.name ?? effort}`)
  }
  return parts.length === 0 ? t.previewEmpty : `${t.previewLabel}：${parts.join(' · ')}`
}

function snapshot(state) {
  const t = WORDS[state.lang]
  const team = state.team
  const members = activeMembers(team)
  if (!members.some((member) => member.name === state.draft.targetMember)) state.draft.targetMember = members[0]?.name ?? ''
  const target = members.find((member) => member.name === state.draft.targetMember)
  const currentRoute = target === undefined ? undefined : routeOf(target)
  if (currentRoute?.provider === undefined || currentRoute?.model === undefined || parseRoute(state.draft.targetModel) === undefined) {
    const memberEffort = target === undefined ? '' : effortOf(target)
    state.draft.targetModel = currentRoute === undefined ? NONE : `${currentRoute.provider}|${currentRoute.model}${memberEffort === '' ? '' : `|${memberEffort}`}`
  }
  const tasks = Array.isArray(team?.tasks) ? team.tasks : []
  const done = tasks.filter((task) => task.status === 'completed').length
  const active = tasks.filter((task) => task.status === 'in_progress' || task.status === 'claimed').length
  const halted = team?.halted === true
  const routeLabel = (member) => {
    const route = routeOf(member)
    const effort = effortOf(member)
    const item = state.catalog.list.find((entry) => entry.value === `${route.provider}|${route.model}`)
    const name = item?.modelName ?? text(route.model)
    return `${name}${effort === '' ? '' : ` · ${(item?.efforts ?? []).find((entry) => entry.id === effort)?.name ?? effort}`}`
  }
  const memberTone = (status) => (status === 'working' ? 'good' : status === 'removed' ? 'bad' : 'muted')
  const taskTone = (status) => (status === 'completed' ? 'good' : status === 'failed' ? 'bad' : status === 'in_progress' || status === 'claimed' ? 'info' : 'muted')
  const out = {
    ...state.draft,
    notice: state.notice.text === '' ? t.idle : state.notice.text,
    noticeTone: state.notice.tone,
    loaded: state.loaded === true,
    calloutTone: state.notice.tone === 'muted' ? 'info' : state.notice.tone,
    teamName: team === undefined ? t.teamTitle : text(team.name, t.teamTitle),
    phaseLabel: team === undefined ? '' : halted ? t.halted : t.phase[team.phase] ?? t.phase.running,
    phaseTone: team === undefined ? 'muted' : halted ? 'bad' : team.phase === 'staged' ? 'warn' : 'good',
    memberCount: String(members.length),
    taskCount: `${done}/${tasks.length}`,
    doingCount: String(active),
    memberRows: [],
    taskRows: [],
    memberOptions: members.length > 0
      ? members.slice(0, MAX_OPTIONS).map((member) => ({ label: text(member.name), value: text(member.name) }))
      : [{ label: t.noMembers, value: NONE }],
    addModelOptions: modelOptions(state, state.draft.newModel, true),
    switchModelOptions: modelOptions(state, state.draft.targetModel, false),
    removeLabel: state.draft.targetMember === '' ? t.removeIdle : t.removeYes(state.draft.targetMember),
    addPreview: addPreviewOf(state),
    switchLine: target === undefined ? t.pickMember : `${text(target.name)} · ${routeLabel(target)}`,
    // The model this member runs right now, so the panel never hides it.
    currentModelName: (() => {
      if (target === undefined) return '—'
      const route = routeOf(target)
      if (route.provider === undefined || route.model === undefined) return t.pickModel
      const item = state.catalog.list.find((entry) => entry.value === `${route.provider}|${route.model}`)
      return item?.modelName ?? text(route.model)
    })(),
    // Effort slider for the picked member: positions 0..N, 0 = model default.
    effortMax: (() => {
      if (target === undefined) return 0
      const route = routeOf(target)
      const item = state.catalog.list.find((entry) => entry.value === `${route.provider}|${route.model}`)
      const levels = (item?.efforts ?? []).slice(0, 7)
      const extra = effortOf(target) !== '' && effortOf(target) !== EFFORT_DEFAULT && !levels.some((entry) => entry.id === effortOf(target)) ? 1 : 0
      return levels.length + extra
    })(),
    effortPos: (() => {
      if (target === undefined) return 0
      const route = routeOf(target)
      const item = state.catalog.list.find((entry) => entry.value === `${route.provider}|${route.model}`)
      const levels = (item?.efforts ?? []).slice(0, 7)
      const current = effortOf(target)
      if (current === '' || current === EFFORT_DEFAULT) return 0
      const index = levels.findIndex((entry) => entry.id === current)
      return index >= 0 ? index + 1 : levels.length + 1
    })(),
    effortName: (() => {
      if (target === undefined) return t.effortDefault
      const route = routeOf(target)
      const item = state.catalog.list.find((entry) => entry.value === `${route.provider}|${route.model}`)
      const current = effortOf(target)
      if (current === '' || current === EFFORT_DEFAULT) return t.effortDefault
      return (item?.efforts ?? []).find((entry) => entry.id === current)?.name ?? current
    })(),
    effortTicks: (() => {
      if (target === undefined) return t.effortDefault
      const route = routeOf(target)
      const item = state.catalog.list.find((entry) => entry.value === `${route.provider}|${route.model}`)
      const names = [t.effortDefault, ...(item?.efforts ?? []).slice(0, 7).map((entry) => entry.name)]
      const current = effortOf(target)
      if (current !== '' && current !== EFFORT_DEFAULT && !(item?.efforts ?? []).some((entry) => entry.id === current)) names.push(current)
      return names.join(' · ')
    })(),
    addEffortChoices: effortChoices(state, state.draft.newModel, state.draft.newEffort),
    // Effort slider for the add form: same mapping, driven by the draft.
    addEffortMax: (() => {
      const route = parseRoute(state.draft.newModel)
      const item = route === undefined ? undefined : state.catalog.list.find((entry) => entry.value === `${route.provider}|${route.model}`)
      const levels = (item?.efforts ?? []).slice(0, 7)
      const chosen = state.draft.newEffort
      const extra = chosen !== '' && chosen !== EFFORT_DEFAULT && !levels.some((entry) => entry.id === chosen) ? 1 : 0
      return levels.length + extra
    })(),
    addEffortPos: (() => {
      const route = parseRoute(state.draft.newModel)
      const item = route === undefined ? undefined : state.catalog.list.find((entry) => entry.value === `${route.provider}|${route.model}`)
      const levels = (item?.efforts ?? []).slice(0, 7)
      const chosen = state.draft.newEffort
      if (chosen === '' || chosen === EFFORT_DEFAULT) return 0
      const index = levels.findIndex((entry) => entry.id === chosen)
      return index >= 0 ? index + 1 : levels.length + 1
    })(),
    addEffortName: (() => {
      const route = parseRoute(state.draft.newModel)
      const item = route === undefined ? undefined : state.catalog.list.find((entry) => entry.value === `${route.provider}|${route.model}`)
      const chosen = state.draft.newEffort
      if (chosen === '' || chosen === EFFORT_DEFAULT) return t.effortDefault
      return (item?.efforts ?? []).find((entry) => entry.id === chosen)?.name ?? chosen
    })(),
    addEffortTicks: (() => {
      const route = parseRoute(state.draft.newModel)
      const item = route === undefined ? undefined : state.catalog.list.find((entry) => entry.value === `${route.provider}|${route.model}`)
      const names = [t.effortDefault, ...(item?.efforts ?? []).slice(0, 7).map((entry) => entry.name)]
      const chosen = state.draft.newEffort
      if (chosen !== '' && chosen !== EFFORT_DEFAULT && !(item?.efforts ?? []).some((entry) => entry.id === chosen)) names.push(chosen)
      return names.join(' · ')
    })(),
    captainText: team === undefined ? '' : `${t.captainLabel}：${team.captainSessionId === state.scope.sessionId ? t.captainHere : t.captainElse(team.captainSessionId)}`,
    captainName: team === undefined ? '' : team.captainSessionId === state.scope.sessionId ? t.captainHere : t.captainElse(team.captainSessionId),
    captainTone: team === undefined ? 'muted' : team.captainSessionId === state.scope.sessionId ? 'good' : 'warn',
    captainColor: team === undefined ? 'gray' : team.captainSessionId === state.scope.sessionId ? 'green' : 'orange',
    captainNote: team === undefined ? t.captainNoTeam : team.captainSessionId === state.scope.sessionId ? t.captainIsHere : t.captainIsMember,
    phaseLine: team === undefined ? '' : `${text(team.name, t.teamTitle)} · ${halted ? t.halted : t.phase[team.phase] ?? t.phase.running}`,
    phaseBadge: team === undefined ? '' : halted ? t.halted : t.phase[team.phase] ?? t.phase.running,
  }
  out.memberItems = members.length === 0
    ? [{ title: t.noMembers, subtitle: t.noMembersHint, tone: 'muted' }]
    : members.map((member) => ({
      title: text(member.name),
      subtitle: text(member.role, t.noDuty),
      trailing: routeLabel(member),
      tone: memberTone(member.status),
      action: { id: 'pick-member', args: { name: text(member.name) } },
    }))
  out.taskItems = tasks.length === 0
    ? [{ title: t.noTasks, subtitle: t.noTasksHint, tone: 'muted' }]
    : tasks.map((task) => ({
      title: text(task.subject),
      subtitle: `${text(task.id)} · ${text(task.assignee)}`,
      trailing: t.task[task.status] ?? text(task.status),
      tone: taskTone(task.status),
    }))
  if (team === undefined) {
    out.summary = state.scope.sessionId === undefined ? t.noSession : t.empty
    return out
  }
  const flags = [t.phase[team.phase] ?? t.phase.running]
  if (halted) flags.push(t.halted)
  out.summary = `${text(team.name, t.teamTitle)} · ${flags.join(' · ')} · ${t.members} ${members.length} · ${t.tasks} ${done}/${tasks.length}`
  out.memberRows = members.map((member) => [text(member.name), text(member.role), routeLabel(member), t.member[member.status] ?? text(member.status)])
  out.taskRows = tasks.map((task) => [text(task.id), text(task.subject), text(task.assignee), t.task[task.status] ?? text(task.status)])
  return out
}

function emitAll(state) {
  if (state.emits.size === 0) return
  const data = snapshot(state)
  for (const emit of state.emits.values()) emit(data)
}

function say(state, textValue, tone) {
  state.notice = { text: textValue, tone }
  emitAll(state)
}

async function reload(ctx, state) {
  state.team = (await findTeam(ctx, state.scope.sessionId))?.team
  state.loaded = true
  if (Date.now() - state.catalog.at > CATALOG_TTL_MS && state.loadingCatalog !== true) {
    state.loadingCatalog = true
    void loadCatalog(ctx)
      .then((list) => { state.catalog = { at: Date.now(), list }; emitAll(state) })
      .catch(() => {})
      .finally(() => { state.loadingCatalog = false })
  }
  emitAll(state)
}

/** Runs one action in the background; the panel shows progress and the result. */
function startJob(ctx, state, what, pending, work) {
  const t = WORDS[state.lang]
  // A job that never settles must not lock the panel for good.
  if (state.busy && Date.now() - (state.busySince ?? 0) > BUSY_TIMEOUT_MS) state.busy = false
  if (state.busy) return { toast: t.busy }
  state.busy = true
  state.busySince = Date.now()
  say(state, pending, 'info')
  void (async () => {
    try {
      await work()
    } catch (error) {
      await dbg(`job-${what}-failed`, { message: String(error?.message ?? error), stack: String(error?.stack ?? ''), panels: state.emits.size })
      say(state, t.failed(t.what[what], why(error)), 'bad')
    } finally {
      state.busy = false
      await reload(ctx, state)
    }
  })()
  return { toast: pending }
}

function uniqueName(team, base) {
  const used = new Set((Array.isArray(team?.members) ? team.members : []).map((member) => String(member?.name)))
  if (!used.has(base)) return base
  for (let index = 2; ; index += 1) {
    const candidate = `${base}${index}`
    if (!used.has(candidate)) return candidate
  }
}

async function addMember(ctx, state) {
  const t = WORDS[state.lang]
  const found = await findTeam(ctx, state.scope.sessionId)
  if (found === undefined) throw new Error(t.noTeamAdd)
  const duty = state.draft.newDuty.trim().slice(0, DUTY_MAX)
  let name = state.draft.newName.trim().slice(0, NAME_MAX)
  if (name === '') {
    if (state.v2) throw new Error(t.needName)
    name = uniqueName(found.team, t.autoName)
  }
  const captain = await captainOf(ctx, found.team.captainSessionId)
  if (captain === undefined) throw new Error(t.noCaptain)
  const args = { name }
  // The captain only sees the role in the roster, so a short slice of the duty becomes the role label.
  if (duty !== '') {
    args.role = duty.slice(0, ROLE_MAX)
    args.executionPrompt = duty
  }
  const route = parseRoute(state.draft.newModel)
  if (route !== undefined) {
    args.provider = route.provider
    args.model = route.model
    args.reasoning_effort = state.draft.newEffort === EFFORT_DEFAULT || state.draft.newEffort === '' ? 'default' : state.draft.newEffort
  }
  await dbg('add-member', { sessionId: state.scope.sessionId, team: found.team.id, args })
  let added
  try {
    added = await callTeamTool(ctx, captain, 'agent_teams_add_member', args)
  } catch (error) {
    await dbg('add-member-failed', { message: String(error?.message ?? error), stack: String(error?.stack ?? '') })
    throw error
  }
  state.draft.newName = ''
  state.draft.newDuty = ''
  state.draft.newEffort = EFFORT_DEFAULT
  state.draft.newModel = FOLLOW
  const addedEffort = typeof added?.reasoning_effort === 'string' && added.reasoning_effort !== '' ? ` · ${added.reasoning_effort}` : ''
  say(state, t.added(text(added?.member_name, name), `${text(added?.provider)}/${text(added?.model)}${addedEffort}`), 'good')
}

async function removeMember(ctx, state) {
  const t = WORDS[state.lang]
  const name = state.draft.targetMember.trim()
  if (name === '') throw new Error(t.needMember)
  const found = await findTeam(ctx, state.scope.sessionId)
  if (found === undefined) throw new Error(t.noTeam)
  const captain = await captainOf(ctx, found.team.captainSessionId)
  if (captain === undefined) throw new Error(t.noCaptain)
  await callTeamTool(ctx, captain, 'agent_teams_remove_member', { name })
  state.draft.targetMember = ''
  say(state, t.removed(name), 'good')
}

/** Rename a member by editing team.json directly: AgentTeams has no rename API.
 *  Also updates task assignees so nothing points at the old name. */
async function renameMember(ctx, state, newName) {
  const t = WORDS[state.lang]
  const oldName = state.draft.targetMember.trim()
  if (oldName === '') throw new Error(t.needMember)
  const trimmed = newName.trim().slice(0, NAME_MAX)
  if (trimmed === '') throw new Error(t.needName)
  if (trimmed === oldName) throw new Error(t.renameSame)
  const found = await findTeam(ctx, state.scope.sessionId)
  if (found === undefined) throw new Error(t.noTeam)
  const { team, workspace } = found
  if (team.members.some((member) => member.name === trimmed && member.name !== oldName)) throw new Error(t.renameTaken)
  const filePath = join(workspace, STATE_DIR, team.id, 'team.json')
  const raw = await readFile(filePath, 'utf8')
  const data = JSON.parse(raw)
  const member = data.members.find((entry) => entry.name === oldName)
  if (member === undefined) throw new Error(t.memberGone)
  member.name = trimmed
  for (const task of data.tasks ?? []) {
    if (task.assignee === oldName) task.assignee = trimmed
  }
  await writeFile(filePath, JSON.stringify(data, null, 2), 'utf8')
  state.draft.targetMember = trimmed
  state.draft.renameName = ''
  say(state, t.renamed(oldName, trimmed), 'good')
}

/** Creates the chat's team when the panel is the first place the user starts one. */
const TEAM_NAME = '我的团队'

async function createTeam(ctx, state) {
  const t = WORDS[state.lang]
  const sessionId = state.scope.sessionId
  const existing = await findTeam(ctx, sessionId)
  if (existing !== undefined) {
    const mine = existing.team.captainSessionId === sessionId
    say(state, mine ? t.hasTeam : t.captainIsMember, mine ? 'muted' : 'warn')
    return
  }
  const lead = await captainOf(ctx, sessionId)
  if (lead === undefined) {
    await dbg('create-team-no-captain', { sessionId: String(sessionId), scopeKeys: Object.keys(state.scope ?? {}) })
    throw new Error(t.noCaptain)
  }
  // The team name doubles as the team id across the whole workspace, so a new
  // chat cannot reuse a name another captain already owns. Walk down candidates.
  const tail = String(sessionId).slice(-4)
  const candidates = [TEAM_NAME]
  for (let index = 2; index <= 9; index += 1) candidates.push(`${TEAM_NAME} ${index}`)
  candidates.push(`${TEAM_NAME} · ${tail}`)
  let created
  let lastError
  for (const candidate of candidates) {
    try {
      created = await callTeamTool(ctx, lead, 'agent_teams_create', {
        name: candidate,
        description: '在手机面板里随时加 bot 成员，让它们分工干活。',
        approval: 'required',
      })
      break
    } catch (error) {
      lastError = error
      // Only a taken name is worth retrying; anything else is a real failure.
      if (!/is taken|already exists/i.test(String(error?.message ?? error))) throw error
      await dbg('team-name-taken', { name: candidate })
    }
  }
  if (created === undefined) throw lastError ?? new Error(t.failed(t.what.create, t.teamTaken))
  await dbg('team-created', { team: created?.team_id, phase: created?.phase })
  const teamName = text(created?.team_name, TEAM_NAME)
  say(state, created?.phase === 'staged' ? t.createdStaged(teamName) : t.created(teamName), 'good')
}

async function switchModel(ctx, state, name, route) {
  const t = WORDS[state.lang]
  if (name === '') throw new Error(t.needMember)
  if (route === undefined) throw new Error(t.needModel)
  const found = await findTeam(ctx, state.scope.sessionId)
  if (found === undefined) throw new Error(t.noTeam)
  const { team } = found
  const captainId = team.captainSessionId
  const member = activeMembers(team).find((candidate) => candidate.name === name)
  if (member === undefined) throw new Error(t.memberGone)
  const current = routeOf(member)
  const effort = route.effort
  if (current.provider === route.provider && current.model === route.model && (effort ?? '') === effortOf(member)) throw new Error(t.sameModel)
  const item = state.catalog.list.find((entry) => entry.value === `${route.provider}|${route.model}`)
  const modelName = item?.modelName ?? route.model
  const effortName = effort === undefined ? t.effortDefault : (item?.efforts ?? []).find((entry) => entry.id === effort)?.name ?? effort
  const label = effort === undefined ? modelName : `${modelName} · ${effortName}`
  const onlyEffort = current.provider === route.provider && current.model === route.model
  if (team.phase === 'staged') {
    const captain = await captainOf(ctx, captainId)
    if (captain === undefined) throw new Error(t.noCaptain)
    await callTeamTool(ctx, captain, 'agent_teams_edit_plan', { operations: [{ action: 'update_member', member_name: name, provider: route.provider, model: route.model, reasoning_effort: effort ?? 'default' }] })
    say(state, onlyEffort ? t.switchedEffortStaged(name, effortName) : t.switchedStaged(name, label), 'good')
    return
  }
  if (team.halted === true) throw new Error(t.teamHalted)
  const status = team.runtimeControl?.status ?? 'running'
  let paused = false
  let resumeError
  try {
    if (status !== 'paused' && status !== 'partial') {
      await teamApi(ctx, '/pause', { sessionId: captainId, teamId: team.id })
      paused = true
    }
    for (let attempt = 0; ; attempt += 1) {
      try {
        await teamApi(ctx, '/member-model', { sessionId: captainId, teamId: team.id, members: [{ memberName: name, provider: route.provider, model: route.model, reasoningEffort: effort ?? null }] })
        break
      } catch (error) {
        if (attempt >= 11 || !/wait for pause|still running|must be paused/i.test(why(error))) throw error
        await sleep(1500)
      }
    }
  } finally {
    if (paused) {
      try {
        await teamApi(ctx, '/resume', { sessionId: captainId, teamId: team.id, requestId: randomUUID(), reason: '在面板里调整了成员模型' })
      } catch (error) {
        resumeError = error
      }
    }
  }
  const done = onlyEffort ? t.switchedEffort(name, effortName) : t.switched(name, label)
  say(state, resumeError === undefined ? done : t.resumeFailed(name, label), resumeError === undefined ? 'good' : 'warn')
}

export function apply(ctx) {
  ctx.inject(['dshGo'], (ctx) => {
    ctx.logger?.info?.('dsh-go-bot-team: panels ready v1.6.0')

    /** One live feed per open panel; the first value is sent before any disk read. */
    const dataFor = (id) => (scope, emit, caps) => {
      const state = stateOf(scope)
      // One line per panel open: the support log needs to show what the App sends.
      void dbg(`panel-open-${id}`, { sessionId: scope?.sessionId ?? null, keys: Object.keys(scope ?? {}) })
      state.lang = lang(caps?.locale)
      state.v2 = isV2(caps)
      state.emits.set(id, emit)
      emit(snapshot(state))
      let stopped = false
      const tick = async () => {
        if (stopped) return
        await reload(ctx, state)
      }
      void tick()
      const timer = setInterval(() => { void tick() }, TICK_MS)
      timer.unref?.()
      return () => {
        stopped = true
        clearInterval(timer)
        if (state.emits.get(id) === emit) state.emits.delete(id)
      }
    }

    /** v1 options and the v2 pickers report the chosen value here. */
    const draft = (scope, event) => {
      const state = stateOf(scope)
      const field = String(event?.action ?? event?.id ?? '').slice('draft-'.length)
      const value = pickValue(event?.value, field)
      // Empty string is a real edit: clearing a field must clear it here too.
      if (!(field in state.draft) || typeof value !== 'string') return undefined
      state.draft[field] = value
      if (field === 'targetMember') state.draft.targetModel = ''
      const patch = { [field]: state.draft[field] }
      if (field === 'newName' || field === 'newDuty') {
        // Typing only updates the preview; a full redraw would fight the keyboard.
        patch.addPreview = addPreviewOf(state)
        return { patch }
      }
      void reload(ctx, state)
      return { patch }
    }

    const head = (t, v2) => [
      { type: 'text', text: { $: 'data.summary' } },
      v2
        ? { type: 'text', text: { $: 'data.notice' }, tone: { $: 'data.noticeTone' } }
        : { type: 'text', text: { $: 'data.notice' }, tone: 'muted' },
    ]

    /** Section title: small, semibold, muted — like an iOS grouped-list header. */
    const sectionLabel = (value) => ({
      type: 'text',
      text: value,
      style: { size: 'caption', weight: 'semibold', color: 'gray' },
    })

    /** One grouped card, iOS style: tinted surface, medium padding, small gaps. */
    const card = (children, extra = {}) => ({
      type: 'stack',
      style: { card: 'surface', padding: 'M', gap: 'S', ...extra },
      children,
    })

    /** Small muted helper line under a control. */
    const hint = (value) => ({
      type: 'text',
      text: value,
      style: { size: 'caption' },
      tone: 'muted',
    })

    /** The team has not been read from disk yet: say so instead of guessing there is none. */
    const waiting = (t, v2, title) => {
      const body = [{ type: 'text', text: t.loading, tone: 'muted' }]
      return v2 ? { v: 2, type: 'stack', title, children: body } : { type: 'stack', title, children: body }
    }

    const teamView = (scope, caps) => {
      const t = WORDS[lang(caps?.locale)]
      const v2 = isV2(caps)
      const state = stateOf(scope)
      if (state.loaded !== true) return waiting(t, v2, t.teamTitle)
      const noTeam = state.team === undefined
      if (!v2) {
        return {
          type: 'stack',
          title: t.teamTitle,
          children: [
            ...head(t, false),
            { type: 'text', text: t.members },
            { type: 'table', columns: t.memberColumns, rows: { $: 'data.memberRows' } },
            { type: 'text', text: t.tasks },
            { type: 'table', columns: t.taskColumns, rows: { $: 'data.taskRows' } },
            noTeam
              ? { type: 'actions', items: [{ label: t.createTeam, action: 'create-team' }] }
              : { type: 'actions', items: [{ label: t.addTitle, action: 'open-add' }, { label: t.switchHead, action: 'open-switch' }] },
          ],
        }
      }
      return {
        v: 2,
        type: 'stack',
        title: { $: 'data.teamName' },
        accent: 'app',
        style: { gap: 'S' },
        children: [
          // Status strip: four quiet metrics, no loud colours.
          card([
            {
              type: 'row',
              style: { gap: 'S' },
              children: [
                { type: 'metric', label: t.phaseName, value: { $: 'data.phaseLabel' } },
                { type: 'metric', label: t.members, value: { $: 'data.memberCount' } },
                { type: 'metric', label: t.tasks, value: { $: 'data.taskCount' } },
                { type: 'metric', label: t.doing, value: { $: 'data.doingCount' } },
              ],
            },
          ], { padding: 'S' }),
          // Captain: neutral text with an inline coloured name, not a coloured paragraph.
          card([
            {
              type: 'text',
              text: { $: 'data.captainText' },
              style: { size: 'caption' },
              spans: [
                { text: `${t.captainLabel}：`, color: 'gray' },
                { text: { $: 'data.captainName' }, weight: 'semibold', color: { $: 'data.captainColor' } },
              ],
            },
          ], { padding: 'S' }),
          // Members.
          card([
            {
              type: 'row',
              style: { gap: 'S', align: 'center' },
              children: [
                sectionLabel(t.members),
                { type: 'actions', items: [{ label: t.addShort, action: 'open-add', icon: 'add', style: 'plain' }] },
              ],
            },
            { type: 'list', items: { $: 'data.memberItems' } },
          ], { padding: 'S' }),
          // Tasks.
          card([
            sectionLabel(t.tasks),
            { type: 'list', items: { $: 'data.taskItems' } },
          ], { padding: 'S' }),
          // Notice, only when there is something to say.
          { type: 'callout', text: { $: 'data.notice' }, tone: { $: 'data.calloutTone' }, style: { size: 'caption' } },
          noTeam
            ? { type: 'actions', items: [{ label: t.createTeam, action: 'create-team', icon: 'add', style: 'primary' }] }
            : { type: 'actions', items: [
                { label: t.addTitle, action: 'open-add', icon: 'add', style: 'primary' },
                { label: t.switchHead, action: 'open-switch', icon: 'model' },
                { label: t.captainTitle, action: 'open-captain', icon: 'user' },
              ] },
          hint(noTeam ? t.noTeamAdd : t.pickHint),
        ],
      }
    }

    const switchView = (scope, caps) => {
      const t = WORDS[lang(caps?.locale)]
      const v2 = isV2(caps)
      const panelState = stateOf(scope)
      if (panelState.loaded !== true) return waiting(t, v2, t.switchHead)
      if (panelState.team === undefined) {
        return {
          type: 'stack',
          title: t.switchHead,
          children: [
            ...head(t, v2),
            { type: 'text', text: t.noTeamAdd, tone: 'warn' },
            { type: 'actions', items: [{ label: t.createTeam, action: 'create-team' }, { label: t.teamTitle, action: 'open-team' }] },
          ],
        }
      }
      if (!v2) {
        return {
          type: 'stack',
          title: t.switchHead,
          children: [
            ...head(t, false),
            { type: 'text', text: t.pickMember },
            { type: 'options', id: 'draft-targetMember', options: { $: 'data.memberOptions' }, selected: { $: 'data.targetMember' } },
            { type: 'text', text: t.effortHint },
            { type: 'options', id: 'pick-effort', options: { $: 'data.effortChoices' }, selected: { $: 'data.selectedEffort' } },
            { type: 'text', text: t.modelHint },
            { type: 'options', id: 'pick-route', options: { $: 'data.switchModelOptions' }, selected: { $: 'data.targetModel' } },
            { type: 'confirm', id: 'remove-member', confirmLabel: { $: 'data.removeLabel' }, cancelLabel: t.removeNo },
            { type: 'actions', items: [{ label: t.teamTitle, action: 'open-team' }] },
          ],
        }
      }
      return {
        v: 2,
        type: 'stack',
        title: t.switchHead,
        accent: 'app',
        style: { gap: 'S' },
        children: [
          // One quiet bar at the top: the current name as its label, type a new one and press enter.
          { type: 'textField', label: { $: 'data.targetMember' }, bind: 'data.renameName', placeholder: t.renamePlaceholder, maxLength: NAME_MAX, onChange: 'rename-member' },
          // Effort: a slider, one notch per level; releasing applies it.
          // The header row shows which model it is, then the effort it runs at.
          card([
            {
              type: 'row',
              style: { gap: 'S', align: 'center' },
              children: [
                { type: 'text', text: { $: 'data.currentModelName' }, style: { size: 'body', weight: 'medium' } },
                { type: 'text', text: { $: 'data.effortName' }, style: { size: 'body', weight: 'semibold', align: 'end' } },
              ],
            },
            { type: 'slider', label: t.effortLabel, bind: 'data.effortPos', min: 0, max: { $: 'data.effortMax' }, step: 1, onChange: 'pick-effort' },
            hint({ $: 'data.effortTicks' }),
          ], { padding: 'S' }),
          // Model: dropdown, picking applies.
          card([
            sectionLabel(t.pickModel),
            { type: 'select', label: t.pickModel, bind: 'data.targetModel', options: { $: 'data.switchModelOptions' }, onChange: 'pick-route' },
          ], { padding: 'S' }),
          { type: 'callout', text: { $: 'data.notice' }, tone: { $: 'data.calloutTone' }, style: { size: 'caption' } },
          // Danger zone, visually separated.
          card([
            sectionLabel(t.removeIdle),
            { type: 'confirm', id: 'remove-member', confirmLabel: { $: 'data.removeLabel' }, cancelLabel: t.removeNo },
          ], { card: 'outlined', padding: 'S' }),
          { type: 'actions', items: [{ label: t.teamTitle, action: 'open-team', icon: 'group' }] },
          hint(t.switchHint),
        ],
      }
    }

    const captainView = (scope, caps) => {
      const t = WORDS[lang(caps?.locale)]
      const v2 = isV2(caps)
      const state = stateOf(scope)
      if (state.loaded !== true) return waiting(t, v2, t.captainTitle)
      const ready = state.team === undefined
      if (!v2) {
        return {
          type: 'stack',
          title: t.captainTitle,
          children: [
            ...head(t, false),
            { type: 'text', text: { $: 'data.captainText' } },
            { type: 'text', text: { $: 'data.captainNote' }, tone: 'muted' },
            { type: 'text', text: t.captainRule, tone: 'muted' },
            ready
              ? { type: 'actions', items: [{ label: t.captainAction, action: 'create-team' }, { label: t.teamTitle, action: 'open-team' }] }
              : { type: 'actions', items: [{ label: t.teamTitle, action: 'open-team' }] },
          ],
        }
      }
      return {
        v: 2,
        type: 'stack',
        title: t.captainTitle,
        accent: 'app',
        style: { gap: 'S' },
        children: [
          card([
            {
              type: 'text',
              text: { $: 'data.captainText' },
              style: { size: 'caption' },
              spans: [
                { text: `${t.captainLabel}：`, color: 'gray' },
                { text: { $: 'data.captainName' }, weight: 'semibold', color: { $: 'data.captainColor' } },
              ],
            },
            hint({ $: 'data.captainNote' }),
          ], { padding: 'S' }),
          card([
            sectionLabel(t.captainTitle),
            { type: 'text', text: t.captainRule, style: { size: 'caption' }, tone: 'muted' },
          ], { padding: 'S' }),
          ready
            ? { type: 'actions', items: [{ label: t.captainAction, action: 'create-team', icon: 'add', style: 'primary' }, { label: t.teamTitle, action: 'open-team', icon: 'group' }] }
            : { type: 'actions', items: [{ label: t.teamTitle, action: 'open-team', icon: 'group' }] },
        ],
      }
    }

    const addView = (scope, caps) => {
      const t = WORDS[lang(caps?.locale)]
      const v2 = isV2(caps)
      const addState = stateOf(scope)
      if (addState.loaded !== true) return waiting(t, v2, t.addTitle)
      const noTeam = addState.team === undefined
      const tail = [
        { type: 'text', text: t.addHint, tone: 'muted' },
        { type: 'actions', items: [{ label: t.teamTitle, action: 'open-team' }] },
      ]
      if (noTeam) {
        return {
          type: 'stack',
          title: t.addTitle,
          children: [
            ...head(t, v2),
            { type: 'text', text: t.noTeamAdd, tone: 'warn' },
            { type: 'actions', items: [{ label: t.createTeam, action: 'create-team' }] },
            ...tail,
          ],
        }
      }
      if (!v2) {
        return {
          type: 'stack',
          title: t.addTitle,
          children: [
            ...head(t, false),
            { type: 'text', text: t.modelLabel },
            { type: 'options', id: 'draft-newModel', options: { $: 'data.addModelOptions' }, selected: { $: 'data.newModel' } },
            { type: 'text', text: t.effortHint },
            { type: 'options', id: 'pick-new-effort', options: { $: 'data.addEffortChoices' }, selected: { $: 'data.newEffort' } },
            { type: 'text', text: t.oldApp, tone: 'muted' },
            { type: 'actions', items: [{ label: t.add, action: 'add-member' }] },
            ...tail,
          ],
        }
      }
      return {
        v: 2,
        type: 'stack',
        title: t.addTitle,
        accent: 'app',
        style: { gap: 'S' },
        children: [
          { type: 'callout', text: { $: 'data.notice' }, tone: { $: 'data.calloutTone' }, style: { size: 'caption' } },
          card([
            {
              type: 'form',
              submitLabel: t.add,
              submit: { id: 'add-member', args: { newName: { $: 'data.newName' }, newDuty: { $: 'data.newDuty' }, newModel: { $: 'data.newModel' }, newEffort: { $: 'data.newEffort' } } },
              children: [
                { type: 'textField', label: t.nameLabel, bind: 'data.newName', placeholder: t.namePlaceholder, maxLength: NAME_MAX, onChange: 'draft-newName' },
                { type: 'textField', label: t.dutyLabel, bind: 'data.newDuty', placeholder: t.dutyPlaceholder, maxLength: DUTY_MAX, multiline: true, maxLines: 4, onChange: 'draft-newDuty' },
                { type: 'select', label: t.modelLabel, bind: 'data.newModel', options: { $: 'data.addModelOptions' }, onChange: 'draft-newModel' },
                { type: 'text', text: { $: 'data.addEffortName' }, style: { size: 'body', weight: 'semibold' } },
                { type: 'slider', label: t.effortLabel, bind: 'data.addEffortPos', min: 0, max: { $: 'data.addEffortMax' }, step: 1, onChange: 'pick-new-effort' },
                { type: 'text', text: { $: 'data.addEffortTicks' }, style: { size: 'caption' }, tone: 'muted' },
              ],
            },
          ], { padding: 'S' }),
          card([
            sectionLabel(t.previewLabel),
            { type: 'text', text: { $: 'data.addPreview' }, style: { size: 'caption' } },
          ], { padding: 'S' }),
          hint(t.dutyHint),
          { type: 'actions', items: [{ label: t.teamTitle, action: 'open-team', icon: 'group' }] },
        ],
      }
    }

    const take = (state, event, fields) => {
      for (const field of fields) {
        const value = pickValue(event?.value, field)
        if (typeof value === 'string') state.draft[field] = value
      }
    }

    ctx.dshGo.panel('team', {
      view: teamView,
      data: dataFor('team'),
      actions: {
        'pick-member': (scope, event) => {
          const state = stateOf(scope)
          const name = pickValue(event?.value, 'name')
          if (typeof name === 'string' && name !== '') {
            state.draft.targetMember = name
            state.draft.targetModel = ''
          }
          void reload(ctx, state)
          return { open: 'panel:switch' }
        },
        'open-switch': () => ({ open: 'panel:switch' }),
        'open-captain': () => ({ open: 'panel:captain' }),
        'create-team': (scope) => {
          const state = stateOf(scope)
          return startJob(ctx, state, 'create', WORDS[state.lang].creating, () => createTeam(ctx, state))
        },
        'open-add': () => ({ open: 'panel:add' }),
      },
    })

    ctx.dshGo.panel('switch', {
      view: switchView,
      data: dataFor('switch'),
      actions: {
        'draft-targetMember': draft,
        'draft-targetModel': draft,
        'pick-effort': (scope, event) => {
          const state = stateOf(scope)
          const t = WORDS[state.lang]
          const member = activeMembers(state.team).find((candidate) => candidate.name === state.draft.targetMember)
          if (member === undefined) return { toast: t.needMember }
          const route = routeOf(member)
          if (route.provider === undefined || route.model === undefined) return { toast: t.needModel }
          // Slider sends a numeric position; chips/options send an id string.
          const raw = event?.value
          const position = typeof raw === 'number' ? raw : typeof raw?.value === 'number' ? raw.value : typeof raw?.effortPos === 'number' ? raw.effortPos : undefined
          let effort
          if (position !== undefined) {
            const id = memberEffortAt(state, member, position)
            effort = id === EFFORT_DEFAULT || id === '' ? undefined : id
          } else {
            const value = pickValue(event?.value, 'value') ?? pickValue(event?.value, 'selectedEffort')
            effort = value === EFFORT_DEFAULT || value === '' || value === undefined ? undefined : value
          }
          if ((effort ?? '') === effortOf(member)) return { toast: t.sameModel }
          return startJob(ctx, state, 'switch', t.switching, () => switchModel(ctx, state, member.name, { provider: route.provider, model: route.model, effort }))
        },
        'pick-route': (scope, event) => {
          const state = stateOf(scope)
          const t = WORDS[state.lang]
          const member = activeMembers(state.team).find((candidate) => candidate.name === state.draft.targetMember)
          if (member === undefined) return { toast: t.needMember }
          const value = pickValue(event?.value, 'value') ?? pickValue(event?.value, 'targetModel')
          const route = parseRoute(value)
          if (route === undefined) return undefined
          const current = routeOf(member)
          if (route.provider === current.provider && route.model === current.model && (route.effort ?? '') === effortOf(member)) return { toast: t.sameModel }
          state.draft.targetModel = value
          return startJob(ctx, state, 'switch', t.switching, () => switchModel(ctx, state, member.name, route))
        },
        'remove-member': (scope, event) => {
          const state = stateOf(scope)
          if (event?.value?.confirmed !== true) return undefined
          return startJob(ctx, state, 'remove', WORDS[state.lang].removing, () => removeMember(ctx, state))
        },
        'draft-renameName': draft,
        'rename-member': (scope, event) => {
          const state = stateOf(scope)
          const value = (pickValue(event?.value, 'renameName') ?? state.draft.renameName).trim()
          // Typing fires this on every keystroke: ignore empty and unchanged values.
          if (value === '' || value === state.draft.targetMember.trim()) return undefined
          return startJob(ctx, state, 'rename', WORDS[state.lang].renaming, () => renameMember(ctx, state, value))
        },
        'open-team': () => ({ open: 'panel:team' }),
      },
    })

    ctx.dshGo.panel('captain', {
      view: captainView,
      data: dataFor('captain'),
      actions: {
        'create-team': (scope) => {
          const state = stateOf(scope)
          return startJob(ctx, state, 'create', WORDS[state.lang].creating, () => createTeam(ctx, state))
        },
        'open-team': () => ({ open: 'panel:team' }),
      },
    })

    ctx.dshGo.panel('add', {
      view: addView,
      data: dataFor('add'),
      actions: {
        'draft-newName': draft,
        'draft-newDuty': draft,
        'pick-new-effort': (scope, event) => {
          const state = stateOf(scope)
          const raw = event?.value
          const position = typeof raw === 'number' ? raw : typeof raw?.value === 'number' ? raw.value : typeof raw?.addEffortPos === 'number' ? raw.addEffortPos : undefined
          if (position !== undefined) {
            state.draft.newEffort = addEffortAt(state, position)
            void reload(ctx, state)
            return { patch: { newEffort: state.draft.newEffort, addEffortName: snapshot(state).addEffortName, addPreview: addPreviewOf(state) } }
          }
          const value = pickValue(event?.value, 'value') ?? pickValue(event?.value, 'newEffort')
          if (typeof value !== 'string') return undefined
          state.draft.newEffort = value
          void reload(ctx, state)
          return { patch: { newEffort: value, addEffortName: snapshot(state).addEffortName, addPreview: addPreviewOf(state) } }
        },
        'draft-newModel': draft,
        'add-member': (scope, event) => {
          const state = stateOf(scope)
          take(state, event, ['newName', 'newDuty', 'newModel', 'newEffort'])
          return startJob(ctx, state, 'add', WORDS[state.lang].adding, () => addMember(ctx, state))
        },
        'create-team': (scope) => {
          const state = stateOf(scope)
          return startJob(ctx, state, 'create', WORDS[state.lang].creating, () => createTeam(ctx, state))
        },
        'open-team': () => ({ open: 'panel:team' }),
      },
    })
  })
}
