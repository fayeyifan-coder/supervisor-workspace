export const reportSchema=[
  ["daily_report_settings","table",`CREATE TABLE daily_report_settings (
    revision INTEGER PRIMARY KEY CHECK(revision>=1), request_id TEXT NOT NULL UNIQUE,
    request_sha256 TEXT NOT NULL, identity_json TEXT NOT NULL CHECK(json_valid(identity_json) AND json_type(identity_json)='object'),
    items_json TEXT NOT NULL CHECK(json_valid(items_json) AND json_type(items_json)='array'), saved_at INTEGER NOT NULL
  ) STRICT`],
  ["daily_report_revisions","table",`CREATE TABLE daily_report_revisions (
    report_on TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision>=1), request_id TEXT NOT NULL UNIQUE,
    request_sha256 TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('draft','confirmed')),
    template_kind TEXT NOT NULL CHECK(template_kind IN ('weekday','weekend','brief')),
    template_version INTEGER NOT NULL CHECK(template_version>=1),
    settings_revision INTEGER REFERENCES daily_report_settings(revision),
    draft_json TEXT NOT NULL CHECK(json_valid(draft_json) AND json_type(draft_json)='object'),
    body TEXT NOT NULL, origin TEXT NOT NULL CHECK(origin IN ('composed','pasted')),
    saved_at INTEGER NOT NULL, confirmed_at INTEGER,
    CHECK((state='confirmed')=(confirmed_at IS NOT NULL)),
    PRIMARY KEY(report_on,revision)
  ) STRICT`],
] as const;
export const reportTables=reportSchema.map(row=>row[0]);
export const reportIndexes=["sqlite_autoindex_daily_report_settings_1","sqlite_autoindex_daily_report_revisions_1","sqlite_autoindex_daily_report_revisions_2"];
export const reportReferenceSchema=[
  ["daily_report_references","table",`CREATE TABLE daily_report_references (
    id TEXT PRIMARY KEY, reference_on TEXT NOT NULL,
    reference_kind TEXT NOT NULL CHECK(reference_kind IN ('handover','company')),
    title TEXT NOT NULL, body TEXT NOT NULL, saved_at INTEGER NOT NULL, request_sha256 TEXT NOT NULL
  ) STRICT`],
  ["daily_report_references_by_date","index",`CREATE INDEX daily_report_references_by_date ON daily_report_references(reference_on,saved_at)`],
] as const;
