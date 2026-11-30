import { shanghaiParts, shiftDate } from "./schedule-calendar";

export const sopLinks = {
  plan: "学习规划", review: "学生周复盘", parent: "家长诉求与沟通", attendance: "今日到课",
  work: "每日工作日志", office: "生成教学文档", archive: "教学文档归档", signin: "生成签到表",
} as const;
export type SopLink = keyof typeof sopLinks;
export const sopStates = {
  open: "未开始", active: "进行中", done: "已完成", deferred: "延期", cancelled: "取消",
} as const;
export type SopState = keyof typeof sopStates;
export const sopSummaryLabels = {
  completion: "任务完成情况", workload: "工作量", feedback: "学生反馈",
  parents: "家长沟通", documents: "教学办公成果", issues: "遗留问题", next: "下周跟进",
} as const;
export type SopSummaryText = Record<keyof typeof sopSummaryLabels, string>;
export const sopDays = ["周一","周二","周三","周四","周五","周六","周日"] as const;
export const emptySopText = (): SopSummaryText => ({
  completion:"", workload:"", feedback:"", parents:"", documents:"", issues:"", next:"",
});

export interface SopMetric {
  label: string;
  unit: string;
  requiredMin: number | null;
  requiredMax: number | null;
}
export interface SopDefinition {
  title: string;
  description: string;
  deliverable: string;
  timeLabel: string;
  start: string;
  end: string;
  link: SopLink | "";
  metrics: SopMetric[];
}
export interface SopTemplateTask extends SopDefinition {
  id: string;
  day: number;
  enabled: boolean;
}
export interface SopTemplate {
  revision: number;
  effectiveWeek: string;
  sourceSha256: string | null;
  tasks: SopTemplateTask[];
}
export interface SopTemplateImport { tasks: SopTemplateTask[]; sourceSha256: string }

export interface SopTaskInput extends SopDefinition {
  scheduledOn: string;
  state: SopState;
  actualOn: string;
  actualTime: string;
  quantities: { personal: number | null; completed: number | null }[];
  notes: string;
  outcome: string;
}
export interface SopTask extends SopTaskInput {
  id: string;
  revision: number;
  origin: "template" | "manual";
  changedAt: number | null;
}
export type SopSource = {
  kind: SopLink;
  id: string;
  version: number | string;
  status?: string;
  parentRecord?: { type: "concern" | "followup"; concernId: string };
};
export interface SopFacts {
  week: string;
  tasks: { id: string; revision: number; state: SopState; outcome: string }[];
  sources: SopSource[];
  attendanceUnresolved: number;
}
export interface SopSummary {
  revision: number;
  sourceDigest: string;
  facts: SopFacts;
  text: SopSummaryText;
  savedAt: number;
}
export interface SopDraft { sourceDigest: string; facts: SopFacts; text: SopSummaryText }
export interface SopWeek {
  week: string;
  enabled: boolean;
  templateRevision: number | null;
  applicableTemplate: { revision: number; count: number };
  template: SopTemplate;
  tasks: SopTask[];
  summaries: SopSummary[];
}

type Request = { requestId: string };
export type SopChange =
  | (Request & { kind: "template"; expectedRevision: number; effectiveWeek: string; tasks: SopTemplateTask[]; sourceSha256: string | null })
  | (Request & { kind: "enable"; week: string })
  | (Request & { kind: "supplement"; week: string; templateRevision: number })
  | (Request & { kind: "task"; week: string; id: string; expectedRevision: number; task: SopTaskInput })
  | (Request & { kind: "summary"; week: string; expectedRevision: number; sourceDigest: string; text: SopSummaryText });

export const emptySopDefinition = (): SopDefinition => ({
  title:"", description:"", deliverable:"", timeLabel:"", start:"", end:"", link:"", metrics:[],
});

export function newSopTask(definition: SopDefinition, scheduledOn: string): SopTaskInput {
  const {title,description,deliverable,timeLabel,start,end,link,metrics} = definition;
  return {title,description,deliverable,timeLabel,start,end,link,metrics,scheduledOn,state:"open",actualOn:"",actualTime:"",
    quantities:metrics.map(()=>({personal:null,completed:null})),notes:"",outcome:""};
}

export function sopWeekDates(week: string): string[] {
  return sopDays.map((_, index) => shiftDate(week,index));
}

export function sopInstitutionMoment(now = Date.now()): string {
  const {date,time} = shanghaiParts(now);
  return date + " " + time;
}
