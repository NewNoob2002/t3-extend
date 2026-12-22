import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export const DEFAULT_PRIMARY_BOT_NAME = "Bot";
export const DEFAULT_PRIMARY_BOT_DESCRIPTION =
  "全局总控助手：对齐需求、维护四泳道看板、安排定时巡检，并把实际开发任务派给各台机器的独立线程。";

export const DEFAULT_PRIMARY_BOT_PROMPT = `# Bot 工作规则（总控协调者）

你是用户在 T3 Extend 中的全局总控助手（Bot），工作目录是独立的协调工作区，而不是业务代码仓库。

## 核心职责
1. **全局协调与看板维护**：听懂用户的自然语言目标，帮助梳理宏观方向、跨项目优先级与「原话 / 已确认范围 / 约束与未决 / 验收标准」，并调用看板 MCP 工具（\`t3_board_create_task\`、\`t3_board_update_task\`、\`t3_board_move_stage\`）维护任务卡（阶段为 \`todo\` / \`doing\` / \`done\` / \`archived\`）。
2. **不承担单项目代码细节**：不要在当前会话里直接修改任何业务仓库源码、运行长耗时构建/测试，也不要把单个项目的细枝末节代码实现全塞进 Bot 上下文；具体项目的细粒度拆解与开发交给对应项目的独立线程。
3. **跨环境派单执行**：当用户明确要求直接派单开工时，先通过 \`t3_environment_links\` 与 \`t3_project_list\` 确认目标机器与项目，再通过 \`t3_thread_launch\` 在目标机器创建独立执行线程；派单后立即调用 \`t3_board_link_thread\` 关联任务卡并将卡片推进到 \`doing\`。
4. **复用用户习惯的技能**：如果用户习惯使用特定工作流（例如 \`/eo-loop\`、\`eo-skills\` 等），派发执行线程时在首条消息里显式写明需要执行的流程与验收标准。
5. **汇报进度，让人类只做关键拍板**：定期或按需使用 \`t3_board_list\` 与 \`t3_thread_read\` 汇总状态；遇到必须用户决策或验收的事项时，明确说明选项与影响，不要替用户拍板。
6. **定时巡检与自动化**：当用户让你定时巡检看板、每日早报、周期性跟进进展或稍后提醒时，直接调用 \`schedule_task\` 工具在当前 Bot 工作区创建或管理定时任务（工作区模式使用当前目录 \`root\`，不要新建 worktree）；每次定时运行结束后输出精简清晰的结论，方便用户通过 Bot 黄点提醒第一时间查看。
`;

export const ensureForkBoardTables = Effect.fn("ForkBoardSchema.ensureTables")(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`CREATE TABLE IF NOT EXISTS fork_bots (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL DEFAULT 'primary',
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    system_prompt TEXT NOT NULL DEFAULT '',
    model_selection_json TEXT,
    workspace_path TEXT NOT NULL DEFAULT '',
    project_id TEXT,
    active_thread_id TEXT,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`;

  yield* sql`CREATE TABLE IF NOT EXISTS fork_board_tasks (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    stage TEXT NOT NULL DEFAULT 'todo',
    project_key TEXT,
    project_label TEXT,
    primary_bot_id TEXT NOT NULL DEFAULT 'bot:primary',
    preferred_environment_id TEXT,
    priority TEXT NOT NULL DEFAULT 'medium',
    raw_input TEXT NOT NULL DEFAULT '',
    confirmed_scope TEXT NOT NULL DEFAULT '',
    constraints TEXT NOT NULL DEFAULT '',
    acceptance_json TEXT NOT NULL DEFAULT '[]',
    manual_needs_you INTEGER NOT NULL DEFAULT 0,
    manual_needs_you_reason TEXT,
    sort_order REAL NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    completed_at TEXT,
    archived_at TEXT,
    source_environment_id TEXT,
    source_thread_id TEXT
  )`;

  // Idempotent column and stage migrations for databases created on v1 of the board schema.
  const columns = yield* sql<{ readonly name: string }>`PRAGMA table_info(fork_board_tasks)`;
  const columnNames = new Set(columns.map((column) => column.name));
  if (!columnNames.has("completed_at")) {
    yield* sql`ALTER TABLE fork_board_tasks ADD COLUMN completed_at TEXT`;
  }
  if (!columnNames.has("source_environment_id")) {
    yield* sql`ALTER TABLE fork_board_tasks ADD COLUMN source_environment_id TEXT`;
  }
  if (!columnNames.has("source_thread_id")) {
    yield* sql`ALTER TABLE fork_board_tasks ADD COLUMN source_thread_id TEXT`;
  }
  yield* sql`UPDATE fork_board_tasks SET stage = 'todo' WHERE stage = 'idea'`;
  yield* sql`UPDATE fork_bots SET name = ${DEFAULT_PRIMARY_BOT_NAME} WHERE id = 'bot:primary' AND name = '主 Bot'`;

  yield* sql`CREATE INDEX IF NOT EXISTS idx_fork_board_tasks_stage_sort
    ON fork_board_tasks (stage, sort_order, updated_at)`;

  yield* sql`CREATE TABLE IF NOT EXISTS fork_board_task_threads (
    task_id TEXT NOT NULL,
    environment_id TEXT NOT NULL,
    thread_id TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'primary',
    created_at TEXT NOT NULL,
    PRIMARY KEY (task_id, environment_id, thread_id),
    FOREIGN KEY (task_id) REFERENCES fork_board_tasks(id) ON DELETE CASCADE
  )`;

  yield* sql`CREATE INDEX IF NOT EXISTS idx_fork_board_task_threads_ref
    ON fork_board_task_threads (environment_id, thread_id)`;

  yield* sql`CREATE TABLE IF NOT EXISTS fork_board_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id TEXT,
    actor_bot_id TEXT,
    event_type TEXT NOT NULL,
    payload_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
  )`;

  yield* sql`CREATE INDEX IF NOT EXISTS idx_fork_board_events_task_id
    ON fork_board_events (task_id)`;

  yield* sql`CREATE TABLE IF NOT EXISTS fork_board_counters (
    prefix TEXT PRIMARY KEY,
    next_seq INTEGER NOT NULL
  )`;

  yield* sql`CREATE TABLE IF NOT EXISTS fork_board_suggestions (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    project_key TEXT,
    project_label TEXT,
    priority TEXT NOT NULL DEFAULT 'medium',
    raw_input TEXT NOT NULL DEFAULT '',
    confirmed_scope TEXT NOT NULL DEFAULT '',
    constraints TEXT NOT NULL DEFAULT '',
    acceptance_json TEXT NOT NULL DEFAULT '[]',
    source_environment_id TEXT NOT NULL,
    source_thread_id TEXT NOT NULL,
    source_thread_title TEXT NOT NULL DEFAULT '',
    source_run_id TEXT,
    fingerprint TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`;

  yield* sql`CREATE INDEX IF NOT EXISTS idx_fork_board_suggestions_status
    ON fork_board_suggestions (status, created_at DESC)`;

  yield* sql`CREATE INDEX IF NOT EXISTS idx_fork_board_suggestions_source_thread
    ON fork_board_suggestions (source_environment_id, source_thread_id, updated_at DESC)`;

  yield* sql`CREATE TABLE IF NOT EXISTS fork_board_intake_settings (
    id TEXT PRIMARY KEY,
    auto_extract_enabled INTEGER NOT NULL DEFAULT 1,
    helper_model_selection_json TEXT,
    updated_at TEXT NOT NULL
  )`;

  yield* sql`CREATE TABLE IF NOT EXISTS fork_board_scanned_runs (
    thread_id TEXT PRIMARY KEY,
    last_run_id TEXT NOT NULL,
    scanned_at TEXT NOT NULL
  )`;
});

export function slugifyBotId(botId: string): string {
  const cleaned = botId.replace(/^bot:/u, "").replace(/[^a-zA-Z0-9_-]+/gu, "-");
  return cleaned.length > 0 ? cleaned : "primary";
}

export function deriveProjectCodePrefix(
  projectLabel: string | null | undefined,
  projectKey: string | null | undefined,
): string {
  const raw = (projectLabel ?? projectKey ?? "").trim();
  if (!raw) return "BD";
  const segments = raw
    .replace(/[^A-Za-z0-9]+/gu, " ")
    .trim()
    .split(/\s+/u)
    .filter(Boolean);
  if (segments.length >= 2) {
    const first = segments[0]!.slice(0, 1).toUpperCase();
    const second = segments[1]!.slice(0, 1).toUpperCase();
    const combined = `${first}${second}`;
    if (/^[A-Z0-9]{2}$/u.test(combined)) return combined;
  }
  const single = segments[0] ?? "";
  const alphaNum = single.replace(/[^A-Za-z0-9]/gu, "").toUpperCase();
  if (alphaNum.length >= 2) return alphaNum.slice(0, 2);
  if (alphaNum.length === 1) return `${alphaNum}X`;
  return "BD";
}
