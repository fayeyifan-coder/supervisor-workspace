import type { ReviewRange } from "./learning-week-review";

import type {PlanVersion} from "./study-plan-model";
export type OfficeKind = "progress" | "parent" | "weekly" | "plan";
export const officeTitles:Record<OfficeKind,string>={progress:"个人周学习进度表",parent:"月度家校沟通表",weekly:"多学生每周复盘表",plan:"个人半年执行规划"};
export type OfficeSource = "prefer-confirmed" | "confirmed" | "live";
export type Metric = "duration" | "before" | "after" | "health" | "progress" | "effective";
export interface ManualMetric { factId: string; metric: Metric; value: string; unit: string; source: string }
export interface OfficeEdit { id: string; feedback?: string; evaluation: string; issues: string; next: string; metrics: ManualMetric[] }
export interface OfficeInput {
 kind: OfficeKind; range: ReviewRange; source: OfficeSource; studentIds: string[] | null;
 revisions?: Record<string, number>;
 plans?: Record<string,{planId:string;revision:number}>;
}
const completionLabels:Record<string,string>={complete:"明确完成",partial:"部分完成",incomplete:"未完成",
 "完成":"明确完成","已完成":"明确完成","部分完成":"部分完成","未完成":"未完成"};
export function officeCompletion(completion:string,evidence?:{teaching:string;skipped:boolean}){
 const teaching=completionLabels[evidence?.teaching??completion];
 const skipped=evidence?.skipped||completion==="skipped";
 if(skipped)return teaching?teaching+"（流程跳过）":"跳过";
 return teaching??"完成程度未评估";
}
export interface OfficeFact {
 workflowSkipped?:boolean;
 id: string; date: string; subject: string; content: string; topic: string; minutes: number | null;
 completion: string; tags: string[]; issue: string; intervention: string; next: string;
}
export interface OfficeMonthWeek {
 range: ReviewRange; learning:string[]; results:string[]; contacts:string[]; statuses:string[]; concerns:string[]; sources:string[];
 attendance?:string;
 review:{revision:number;digest:string;evaluation:string;issues:string;next:string}|null;
}
export interface OfficeItem {
 weeks?:OfficeMonthWeek[]; feedback?:string;
 planChoices?:{planId:string;revision:number;title:string;effectiveOn:string}[];
 selectedPlan?:PlanVersion; selectedPlanId?:string;
 attendance?:{count:number;minutes:number|null;days?:number;studySeconds?:number|null;missing?:number;pendingConflicts?:number};
 progress?:{planned:number;executed:number;completed:number;skipped:number;uncertain:number};
 contacts?:string[]; followUps?:string[];
 id: string; alias: string; grade: string; range: ReviewRange;
 digest: string; reviewRevision: number | null; confirmedRevisions: number[]; outdated: boolean;
 facts: OfficeFact[]; evaluations: string; issues: string; next: string; checks: string[]; plans: string[];
}
export interface OfficePreview {
 token: string; kind: OfficeKind; templateSha256: string; items: OfficeItem[];
 skipped: { id: string; alias: string; message: string }[];
}
export interface OfficeGenerated { id: string; alias: string; path?: string; archiveId?:string; message?: string; versionFailed?:boolean; sha256?: string; bytes?: number }
export interface OfficeWrite { token: string; edits: OfficeEdit[]; newVersions?:Record<string,string>; selectDestination?:boolean }

export interface OfficeDocumentRecord {
 schema:1; id:string; kind:OfficeKind|"signin"; format:"xlsx"|"xls"|"docx"; status:"generated"|"final"; previousId?:string; displayName:string;
 range:ReviewRange; templateVersion:string; templateSha256:string; createdAt:string; bytes:number; sha256:string; manual:OfficeEdit[]; signinChanges?:import("./signin-calendar").SigninChange[];signinPrintSheets?:string[];
 sources:{studentId:string;digest:string;reviewRevision:number|null;planId?:string;planRevision?:number}[];
}
export interface OfficeArchiveEntry {record:OfficeDocumentRecord;integrity:"ok"|"missing"|"mismatch";path:string}
export interface OfficeArchiveView {location:string;entries:OfficeArchiveEntry[];unfinished:number}
