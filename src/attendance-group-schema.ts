import type { DatabaseSync } from "node:sqlite";
import { WorkspaceFault } from "./workspace-fault";
import { mondayOf, shanghaiMinute, shanghaiParts, weekday } from "./schedule-calendar";

export const groupTables = [
  "attendance_group_requests", "attendance_group_templates", "attendance_group_weeks",
  "attendance_group_visits", "attendance_group_visit_versions", "attendance_reconciliation_versions",
] as const;
export const groupDdl = [
  `CREATE TABLE attendance_group_requests (
    request_id TEXT PRIMARY KEY, command TEXT NOT NULL, payload_sha256 TEXT NOT NULL,
    result_json TEXT NOT NULL CHECK(json_valid(result_json) AND json_type(result_json)='object'),
    committed_at INTEGER NOT NULL
  ) STRICT`,
  `CREATE TABLE attendance_group_templates (
    revision INTEGER PRIMARY KEY CHECK(revision >= 1), effective_week TEXT NOT NULL,
    roster_json TEXT NOT NULL CHECK(json_valid(roster_json) AND json_type(roster_json)='object'),
    request_id TEXT NOT NULL UNIQUE REFERENCES attendance_group_requests(request_id) DEFERRABLE INITIALLY DEFERRED,
    created_at INTEGER NOT NULL
  ) STRICT`,
  `CREATE INDEX attendance_group_template_date ON attendance_group_templates(effective_week,revision)`,
  `CREATE TABLE attendance_group_weeks (
    week_start TEXT PRIMARY KEY, template_revision INTEGER REFERENCES attendance_group_templates(revision),
    request_id TEXT NOT NULL UNIQUE REFERENCES attendance_group_requests(request_id) DEFERRABLE INITIALLY DEFERRED,
    enabled_at INTEGER NOT NULL
  ) STRICT`,
  `CREATE TABLE attendance_group_visits (
    id TEXT PRIMARY KEY, week_start TEXT NOT NULL REFERENCES attendance_group_weeks(week_start),
    student_id TEXT NOT NULL, visit_on TEXT NOT NULL, slot TEXT NOT NULL CHECK(slot IN ('day','am','pm')),
    origin TEXT NOT NULL CHECK(origin IN ('template','manual','transfer','walk-in')),
    plan_state TEXT NOT NULL CHECK(plan_state IN ('expected','withdrawn','unplanned')),
    attendance_status TEXT NOT NULL CHECK(attendance_status IN ('pending','attended','leave','absent')),
    actual_study_seconds INTEGER CHECK(actual_study_seconds BETWEEN 0 AND 86400),
    check_in_at INTEGER, check_out_at INTEGER, note TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK(revision >= 1),
    CHECK(check_in_at IS NULL OR check_out_at IS NULL OR check_in_at<=check_out_at),
    CHECK(attendance_status='attended' OR (actual_study_seconds IS NULL AND check_in_at IS NULL AND check_out_at IS NULL)),
    CHECK(plan_state<>'withdrawn' OR attendance_status='pending'),
    UNIQUE(student_id,visit_on,slot)
  ) STRICT`,
  `CREATE INDEX attendance_group_visit_date ON attendance_group_visits(visit_on,slot,attendance_status)`,
  `CREATE TABLE attendance_group_visit_versions (
    visit_id TEXT NOT NULL REFERENCES attendance_group_visits(id), revision INTEGER NOT NULL CHECK(revision >= 1),
    request_id TEXT NOT NULL REFERENCES attendance_group_requests(request_id) DEFERRABLE INITIALLY DEFERRED,
    event TEXT NOT NULL CHECK(event IN ('generated','manual','attendance','transferred','makeup','correction')),
    related_visit_id TEXT REFERENCES attendance_group_visits(id), snapshot_json TEXT NOT NULL
      CHECK(json_valid(snapshot_json) AND json_type(snapshot_json)='object'),
    changed_at INTEGER NOT NULL, PRIMARY KEY(visit_id,revision)
  ) STRICT`,
  `CREATE INDEX attendance_group_visit_request ON attendance_group_visit_versions(request_id)`,
  `CREATE TABLE attendance_reconciliation_versions (
    student_id TEXT NOT NULL, scope_on TEXT NOT NULL, phase TEXT NOT NULL CHECK(phase IN ('plan','actual')),
    revision INTEGER NOT NULL CHECK(revision >= 1),
    request_id TEXT NOT NULL UNIQUE REFERENCES attendance_group_requests(request_id) DEFERRABLE INITIALLY DEFERRED,
    refs_json TEXT NOT NULL CHECK(json_valid(refs_json) AND json_type(refs_json)='array'),
    decision_json TEXT NOT NULL CHECK(json_valid(decision_json) AND json_type(decision_json)='object'),
    changed_at INTEGER NOT NULL, PRIMARY KEY(student_id,scope_on,phase,revision)
  ) STRICT`,
  `CREATE INDEX attendance_reconciliation_date ON attendance_reconciliation_versions(scope_on,phase,student_id)`,
] as const;

export const fixedGroups = ["tue","wed","thu","fri","sat-am","sat-pm","sun-am","sun-pm"] as const;
export type FixedGroup = typeof fixedGroups[number];
export function groupDate(value: unknown): value is string {
  return shanghaiMinute(value, "00:00") !== null;
}
export function validGroupSlot(date: string, slot: string): boolean {
  return groupDate(date) && (weekday(date) === 0 || weekday(date) === 6 ? slot === "am" || slot === "pm" : slot === "day");
}
export function verifyGroupStructure(db: DatabaseSync, students: ReadonlySet<string>): void {
  const fail = () => { throw new WorkspaceFault("recovery", "日期分组教务的版本、来源或学生身份不一致。"); };
  const isWeek = (value: unknown) => groupDate(value) && mondayOf(value) === value;
  for (const row of db.prepare("SELECT effective_week,roster_json FROM attendance_group_templates").iterate()) {
    const roster = JSON.parse(String(row.roster_json));
    if (!isWeek(row.effective_week) || Object.keys(roster).length !== fixedGroups.length ||
        fixedGroups.some(key => !Array.isArray(roster[key]) || new Set(roster[key]).size !== roster[key].length ||
          roster[key].some((id: string) => !students.has(id)))) fail();
  }
  for (const row of db.prepare("SELECT week_start FROM attendance_group_weeks").iterate()) if (!isWeek(row.week_start)) fail();
  for (const row of db.prepare("SELECT * FROM attendance_group_visits").iterate()) {
    const date = String(row.visit_on);
    if (!students.has(String(row.student_id)) || !validGroupSlot(date, String(row.slot)) || mondayOf(date) !== row.week_start ||
        [row.check_in_at,row.check_out_at].some(at => at !== null && shanghaiParts(Number(at)).date !== date)) fail();
  }
  const broken = db.prepare(`SELECT 1 FROM attendance_group_visits v
    LEFT JOIN attendance_group_visit_versions h ON h.visit_id=v.id
    GROUP BY v.id HAVING count(h.revision)<>v.revision OR max(h.revision) IS NOT v.revision
    UNION ALL SELECT 1 FROM attendance_group_visit_versions h
      JOIN attendance_group_visits v ON v.id=h.visit_id
      WHERE json_extract(h.snapshot_json,'$.id') IS NOT v.id
        OR json_extract(h.snapshot_json,'$.studentId') IS NOT v.student_id
        OR json_extract(h.snapshot_json,'$.revision') IS NOT h.revision
        OR json_extract(h.snapshot_json,'$.date') IS NOT v.visit_on
        OR json_extract(h.snapshot_json,'$.slot') IS NOT v.slot
        OR (h.revision=v.revision AND (
          json_extract(h.snapshot_json,'$.status') IS NOT v.attendance_status
          OR json_extract(h.snapshot_json,'$.planState') IS NOT v.plan_state
          OR json_extract(h.snapshot_json,'$.studySeconds') IS NOT v.actual_study_seconds
          OR json_extract(h.snapshot_json,'$.checkInAt') IS NOT v.check_in_at
          OR json_extract(h.snapshot_json,'$.checkOutAt') IS NOT v.check_out_at
          OR json_extract(h.snapshot_json,'$.note') IS NOT v.note))
    UNION ALL SELECT 1 FROM attendance_reconciliation_versions GROUP BY student_id,scope_on,phase
      HAVING count(*)<>max(revision) LIMIT 1`).get();
  if (broken) fail();
  const precise=db.prepare("SELECT student_id FROM operation_changes WHERE entity_kind='attendance' AND entity_id=? AND revision=?");
  const clock=Number(db.prepare("PRAGMA user_version").get()?.user_version)>=5
    ? db.prepare("SELECT student_id,visit_on FROM attendance_clock_events WHERE id=? AND revision=?") : null;
  const grouped=db.prepare(`SELECT v.student_id,v.visit_on FROM attendance_group_visit_versions h
    JOIN attendance_group_visits v ON h.visit_id=v.id WHERE h.visit_id=? AND h.revision=?`);
  for (const row of db.prepare("SELECT student_id,scope_on,phase,refs_json,decision_json FROM attendance_reconciliation_versions").iterate()) {
    if (!students.has(String(row.student_id)) || !groupDate(row.scope_on)) fail();
    const pairs=JSON.parse(String(row.decision_json)).pairs;
    if(!Array.isArray(pairs)||pairs.length===0) fail();
    const keys=new Set<string>(), refs:string[][]=[];
    for(const p of pairs){
      if(!p||typeof p.preciseId!=="string"||typeof p.visitId!=="string"||
          !Number.isSafeInteger(p.preciseRevision)||!Number.isSafeInteger(p.visitRevision)||
          (p.choice!=="same"&&p.choice!=="different"))fail();
      const key=p.preciseId+"/"+p.visitId, timed=row.phase==="actual"?clock?.get(p.preciseId,p.preciseRevision):undefined;
      if(timed&&timed.visit_on!==row.scope_on)fail();
      const left=timed??precise.get(p.preciseId,p.preciseRevision), right=grouped.get(p.visitId,p.visitRevision);
      if(keys.has(key)||left?.student_id!==row.student_id||right?.student_id!==row.student_id||right?.visit_on!==row.scope_on)fail();
      keys.add(key);refs.push([p.preciseId,p.visitId]);
    }
    if(JSON.stringify(refs)!==row.refs_json)fail();
  }
}
