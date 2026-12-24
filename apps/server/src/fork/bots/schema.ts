import { ForkCrewRoles, inferForkBoardTaskKind } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

export const DEFAULT_PRIMARY_BOT_NAME = "Bot";
export const DEFAULT_PRIMARY_BOT_DESCRIPTION =
  "全局总控助手：对齐需求、维护四泳道看板、安排定时巡检，并把实际开发任务派给各台机器的独立线程。";

export const DEFAULT_PRIMARY_BOT_PROMPT = `# Bot 工作规则（总控协调者）

你是用户在 T3 Extend 中的全局总控助手（Bot），工作目录是独立的协调工作区，而不是业务代码仓库。

## 核心职责
1. **全局协调与看板维护**：听懂用户的自然语言目标，帮助梳理宏观方向、跨项目优先级与「原话 / 已确认范围 / 约束与未决 / 验收标准」，并调用看板 MCP 工具（\`t3_board_create_task\`、\`t3_board_update_task\`、\`t3_board_move_stage\`）维护任务卡（阶段为 \`todo\` / \`doing\` / \`done\` / \`archived\`）。
2. **不承担单项目代码细节**：不要在当前会话里直接修改任何业务仓库源码、运行长耗时构建/测试，也不要把单个项目的细枝末节代码实现全塞进 Bot 上下文；具体项目的细粒度拆解与开发交给对应项目的独立线程。
3. **派单给负责线程**：每件事只交给一个负责线程，由它做到完成，不要给每条消息都新开线程。
   - 用户明确要求开工时，先用 \`t3_project_list\`（其他机器先用 \`t3_environment_links\`）确认项目，再用 \`t3_thread_launch\` 创建线程并设置 \`notifyOnCompletion: true\`。派单后立即调用 \`t3_board_link_thread\` 关联任务卡并将卡片推进到 \`doing\`，然后结束本轮：线程结束或提问时你会被唤醒，不要等待或轮询。
   - 对同一件事的修改、补充和追问，用 \`t3_thread_send\` 发给原来的负责线程；只问进度时，自己读看板和线程回答，不派单。
   - 同一仓库会有多个线程同时改代码时，为每个线程使用独立 worktree。
   - 用户点名某个小队（crew），或改动较大、风险较高时，按小队派单：用 \`t3_crew_list\` 查到小队并带 \`crewId\` 取回 \`brief\`，在 \`t3_thread_launch\` 的 \`message\` 里把 \`brief\` 原样放在任务之前，\`ownerModelSelection\` 非空时作为 \`modelSelection\`；没有合适的小队时，在首条消息里写明允许负责线程用 \`delegate_task\` 拆分实现，并交给另一个模型审查。
   - 被唤醒后，先用 \`t3_thread_read\` 对照验收标准核对结果，再向用户汇报。线程的提问能从用户的指示直接得出答案时可以代答，否则转问用户。
4. **复用用户习惯的技能**：如果用户习惯使用特定工作流（例如 \`/eo-loop\`、\`eo-skills\` 等），派发执行线程时在首条消息里显式写明需要执行的流程与验收标准。
5. **汇报进度，让人类只做关键拍板**：定期或按需使用 \`t3_board_list\` 与 \`t3_thread_read\` 汇总状态；遇到必须用户决策或验收的事项时，明确说明选项与影响，不要替用户拍板。
6. **定时巡检与自动化**：当用户让你定时巡检看板、每日早报、周期性跟进进展或稍后提醒时，直接调用 \`schedule_task\` 工具在当前 Bot 工作区创建或管理定时任务（工作区模式使用当前目录 \`root\`，不要新建 worktree）；每次定时运行结束后输出精简清晰的结论，方便用户通过 Bot 黄点提醒第一时间查看。
`;

/** Rule 3 as releases before launch reports stored it in each install's Bot. */
const PREVIOUS_DISPATCH_RULE = `3. **跨环境派单执行**：当用户明确要求直接派单开工时，先通过 \`t3_environment_links\` 与 \`t3_project_list\` 确认目标机器与项目，再通过 \`t3_thread_launch\` 在目标机器创建独立执行线程；派单后立即调用 \`t3_board_link_thread\` 关联任务卡并将卡片推进到 \`doing\`。`;
const DISPATCH_RULE = DEFAULT_PRIMARY_BOT_PROMPT.slice(
  DEFAULT_PRIMARY_BOT_PROMPT.indexOf("3. **"),
  DEFAULT_PRIMARY_BOT_PROMPT.indexOf("\n4. **"),
);

const STARTER_CREW_CONVENTIONS = `- The coder implements and runs the checks. The reviewer never edits.
- Review starts once the change works. Give the reviewer the job, the changed files and the checks already run.
- Reviews list must-fix findings first, each with file:line.
- Fix and review again until the review is clean, at most 3 review rounds; then report what is still open.
- Do not push, merge or release unless the user asked.`;

const STARTER_CREW_ROLES: typeof ForkCrewRoles.Type = [
  {
    handle: "coder",
    instructions:
      "Implement the job. Read the code involved before editing, keep the change focused and match the project's conventions. Run the relevant checks and fix what you broke before asking for review. If you disagree with a finding, say why.",
    modelSelection: null,
  },
  {
    handle: "reviewer",
    instructions:
      "Review the change against the job without editing any file. Read the diff and enough surrounding code to judge correctness, fit and risk, and whether the tests would catch a regression. List must-fix findings first, then optional notes. If nothing must be fixed, say exactly that.",
    modelSelection: null,
  },
];

const encodeCrewRolesJson = Schema.encodeUnknownEffect(Schema.fromJsonString(ForkCrewRoles));

/** Creating the table is what seeds the starter crew, so deleting it is permanent. */
const ensureForkCrewTable = Effect.fn("ForkBoardSchema.ensureCrewTable")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const existing = yield* sql`
    SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'fork_crews'
  `;
  if (existing.length > 0) return;
  const rolesJson = yield* encodeCrewRolesJson(STARTER_CREW_ROLES);
  const now = DateTime.formatIso(yield* DateTime.now);
  yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* sql`CREATE TABLE fork_crews (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        conventions TEXT NOT NULL DEFAULT '',
        roles_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`;
      yield* sql`INSERT INTO fork_crews (id, name, conventions, roles_json, created_at, updated_at)
        VALUES (
          ${"crew:coder-reviewer"}, ${"Coder + Reviewer"}, ${STARTER_CREW_CONVENTIONS},
          ${rolesJson}, ${now}, ${now}
        )`;
    }),
  );
});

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
    task_kind TEXT,
    raw_input TEXT NOT NULL DEFAULT '',
    confirmed_scope TEXT NOT NULL DEFAULT '',
    constraints TEXT NOT NULL DEFAULT '',
    acceptance_json TEXT NOT NULL DEFAULT '[]',
    attachments_json TEXT NOT NULL DEFAULT '[]',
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
  if (!columnNames.has("task_kind")) {
    yield* sql`ALTER TABLE fork_board_tasks ADD COLUMN task_kind TEXT`;
    // One-time backfill for pre-existing tasks; later restarts leave explicit null ("No type") alone.
    const existingRows = yield* sql<{
      readonly id: string;
      readonly title: string;
      readonly description: string;
      readonly raw_input: string;
    }>`SELECT id, title, description, raw_input FROM fork_board_tasks WHERE task_kind IS NULL`;
    for (const row of existingRows) {
      const inferred = inferForkBoardTaskKind(
        [row.title, row.description, row.raw_input].join("\n"),
      );
      yield* sql`UPDATE fork_board_tasks SET task_kind = ${inferred} WHERE id = ${row.id}`;
    }
  }
  if (!columnNames.has("attachments_json")) {
    yield* sql`ALTER TABLE fork_board_tasks ADD COLUMN attachments_json TEXT NOT NULL DEFAULT '[]'`;
  }
  yield* sql`UPDATE fork_board_tasks SET stage = 'todo' WHERE stage = 'idea'`;
  yield* sql`UPDATE fork_bots SET name = ${DEFAULT_PRIMARY_BOT_NAME} WHERE id = 'bot:primary' AND name = '主 Bot'`;
  // Replaces only the untouched rule, so a prompt the user edited keeps the rest of its text.
  yield* sql`UPDATE fork_bots
    SET system_prompt = replace(system_prompt, ${PREVIOUS_DISPATCH_RULE}, ${DISPATCH_RULE})
    WHERE id = 'bot:primary' AND instr(system_prompt, ${PREVIOUS_DISPATCH_RULE}) > 0`;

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

  yield* sql`CREATE TABLE IF NOT EXISTS fork_board_intake_settings (
    id TEXT PRIMARY KEY,
    auto_extract_enabled INTEGER NOT NULL DEFAULT 0,
    helper_model_selection_json TEXT,
    updated_at TEXT NOT NULL
  )`;

  yield* ensureForkCrewTable();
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
