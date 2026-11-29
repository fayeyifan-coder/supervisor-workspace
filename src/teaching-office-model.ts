import type { ReviewRange } from "./learning-week-review";

export type OfficeKind = "progress";
export type OfficeSource = "prefer-confirmed" | "confirmed" | "live";
export type Metric = "duration" | "before" | "after" | "health" | "progress" | "effective";
export interface ManualMetric { factId: string; metric: Metric; value: string; unit: string; source: string }
export interface OfficeEdit { id: string; evaluation: string; issues: string; next: string; metrics: ManualMetric[] }
export interface OfficeInput {
 kind: OfficeKind; range: ReviewRange; source: OfficeSource; studentIds: string[] | null;
 revisions?: Record<string, number>;
}
export interface OfficeFact {
 id: string; date: string; subject: string; content: string; topic: string; minutes: number | null;
 completion: string; tags: string[]; issue: string; intervention: string; next: string;
}
export interface OfficeItem {
 id: string; alias: string; grade: string; range: ReviewRange;
 digest: string; reviewRevision: number | null; confirmedRevisions: number[]; outdated: boolean;
 facts: OfficeFact[]; evaluations: string; issues: string; next: string; checks: string[]; plans: string[];
}
export interface OfficePreview {
 token: string; kind: OfficeKind; templateSha256: string; items: OfficeItem[];
 skipped: { id: string; alias: string; message: string }[];
}
export interface OfficeGenerated { id: string; alias: string; path?: string; message?: string; sha256?: string; bytes?: number }
export interface OfficeWrite { token: string; edits: OfficeEdit[] }
