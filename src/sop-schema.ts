import type { DatabaseSync } from "node:sqlite";
import { WorkspaceFault } from "./workspace-fault";

export const sopSchema = [
  ["sop_template_revisions", "table", `CREATE TABLE sop_template_revisions (
    revision INTEGER PRIMARY KEY CHECK(revision >= 1), effective_week TEXT NOT NULL,
    tasks_json TEXT NOT NULL CHECK(json_valid(tasks_json) AND json_type(tasks_json)='array'),
    source_sha256 TEXT, request_id TEXT NOT NULL UNIQUE, request_sha256 TEXT NOT NULL,
    created_at INTEGER NOT NULL
  ) STRICT`],
  ["sop_templates_by_week", "index", `CREATE INDEX sop_templates_by_week ON sop_template_revisions(effective_week,revision)`],
  ["sop_weeks", "table", `CREATE TABLE sop_weeks (
    week_start TEXT PRIMARY KEY, template_revision INTEGER REFERENCES sop_template_revisions(revision),
    request_id TEXT NOT NULL UNIQUE, request_sha256 TEXT NOT NULL, enabled_at INTEGER NOT NULL
  ) STRICT`],
  ["sop_week_tasks", "table", `CREATE TABLE sop_week_tasks (
    id TEXT PRIMARY KEY, week_start TEXT NOT NULL REFERENCES sop_weeks(week_start),
    template_task_id TEXT, origin TEXT NOT NULL CHECK(origin IN ('template','manual')),
    initial_json TEXT NOT NULL CHECK(json_valid(initial_json) AND json_type(initial_json)='object'),
    CHECK((origin='template')=(template_task_id IS NOT NULL)),
    UNIQUE(week_start,template_task_id)
  ) STRICT`],
  ["sop_task_events", "table", `CREATE TABLE sop_task_events (
    task_id TEXT NOT NULL REFERENCES sop_week_tasks(id), revision INTEGER NOT NULL CHECK(revision >= 1),
    request_id TEXT NOT NULL UNIQUE, request_sha256 TEXT NOT NULL, scheduled_on TEXT NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('open','active','done','deferred','cancelled')),
    actual_on TEXT, actual_at INTEGER, snapshot_json TEXT NOT NULL CHECK(json_valid(snapshot_json) AND json_type(snapshot_json)='object'),
    changed_at INTEGER NOT NULL, PRIMARY KEY(task_id,revision)
  ) STRICT`],
  ["sop_events_by_day", "index", `CREATE INDEX sop_events_by_day ON sop_task_events(scheduled_on,state)`],
  ["sop_week_summaries", "table", `CREATE TABLE sop_week_summaries (
    week_start TEXT NOT NULL REFERENCES sop_weeks(week_start), revision INTEGER NOT NULL CHECK(revision >= 1),
    request_id TEXT NOT NULL UNIQUE, request_sha256 TEXT NOT NULL, source_digest TEXT NOT NULL,
    facts_json TEXT NOT NULL CHECK(json_valid(facts_json) AND json_type(facts_json)='object'),
    text_json TEXT NOT NULL CHECK(json_valid(text_json) AND json_type(text_json)='object'),
    saved_at INTEGER NOT NULL, PRIMARY KEY(week_start,revision)
  ) STRICT`],
] as const;

export const sopTables = sopSchema.filter(entry => entry[1] === "table").map(entry => entry[0]);
export const sopIndexes = [
  "sqlite_autoindex_sop_template_revisions_1", "sqlite_autoindex_sop_weeks_1", "sqlite_autoindex_sop_weeks_2",
  "sqlite_autoindex_sop_week_tasks_1", "sqlite_autoindex_sop_week_tasks_2", "sqlite_autoindex_sop_task_events_1",
  "sqlite_autoindex_sop_task_events_2", "sqlite_autoindex_sop_week_summaries_1", "sqlite_autoindex_sop_week_summaries_2",
];

export function verifySopStructure(db: DatabaseSync): void {
  const broken = db.prepare(`SELECT 1 FROM sop_week_tasks t JOIN sop_weeks w USING(week_start)
    LEFT JOIN sop_template_revisions r ON r.revision=w.template_revision
    WHERE t.origin='template' AND NOT EXISTS (
      SELECT 1 FROM json_each(r.tasks_json) j WHERE json_extract(j.value,'$.id')=t.template_task_id
    )
    UNION ALL SELECT 1 FROM sop_task_events GROUP BY task_id HAVING count(*)<>max(revision)
    UNION ALL SELECT 1 FROM sop_week_summaries GROUP BY week_start HAVING count(*)<>max(revision)
    LIMIT 1`).get();
  if (broken) throw new WorkspaceFault("recovery", "督学工作流历史或模板来源不一致。");
}
