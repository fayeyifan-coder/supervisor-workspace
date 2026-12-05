export const feeLabels = {
  package: "课包", annual: "年卡", halfYear: "半年卡", monthly: "月卡", other: "其他", unknown: "待确认",
} as const;
export type FeeType = keyof typeof feeLabels;
export type AttendanceKind = "clock" | "precise" | "group";
export interface ClockBackfill {
  studySeconds: number | null;
  nonBillableMs: number | null;
  original: string;
}
export type FeeSource = { workbook: string; sheet: "term" | "package"; row: number; column?: "C" | "H" | "O" };
export interface FeeTerm {
  studentId: string; revision: number; type: FeeType; effectiveOn: string; expiresOn: string | null;
  note: string; source: FeeSource | null; savedAt: number;
}
export interface ClockVisit {
  id: string; studentId: string; date: string; revision: number; inAt: number; outAt: number | null;
  cancelled: boolean; reason: string; savedAt: number; backfill?: ClockBackfill;
}
export type ClockChange = { requestId: string; id: string; studentId: string; date: string; expectedRevision: number } & (
  { kind: "arrival" | "departure" } |
  { kind: "correction"; inAt: number; outAt: number | null; reason: string; backfill?: ClockBackfill } |
  { kind: "cancel"; reason: string }
);
export interface AttendanceBasis {
  kind: AttendanceKind; id: string; revision: number;
  inAt: number; outAt: number; onsiteMs: number;
}
export interface HourEntry {
  id: string; studentId: string; date: string; kind: "opening" | "credit" | "adjustment" | "charge" | "reverse";
  quantityMs: number; reason: string; termRevision: number; basis: AttendanceBasis | null; nonBillableMs: number;
  reverses: string | null; source: FeeSource | null; savedAt: number;
}
export type FeeChange = { requestId: string; studentId: string } & (
  { kind: "term"; expectedRevision: number; type: FeeType; effectiveOn: string; expiresOn: string | null; note: string;
    opening?: { date: string; quantityMs: number } } |
  { kind: "credit" | "adjustment"; date: string; quantityMs: number; reason: string } |
  { kind: "charge"; date: string; basis: Pick<AttendanceBasis, "kind" | "id" | "revision">;
    quantityMs: number; nonBillableMs: number; reason: string } |
  { kind: "reverse"; entryId: string; reason: string }
);
export interface FeeView { terms: FeeTerm[]; entries: HourEntry[]; remainingMs: number | null; cutoff: string | null }
export interface BillableVisit {
  id: string; kind: AttendanceKind; studentId: string; date: string; slot: "day" | "am" | "pm"; revision: number;
  inAt: number | null; outAt: number | null; onsiteMs: number | null; studySeconds: number | null;
  status: "missingTime" | "conflict" | "priorBalance" | "missingBalance" | "pending" | "confirmed" | "review" | "notPackage";
  entry: HourEntry | null; contradictions?: ("leave" | "absent")[]; attendanceNeedsReview?: true; backfill?: ClockBackfill;
}
export interface FeeDay {
  types: Record<string, FeeType>; cutoffs: Record<string, string | null>; visits: BillableVisit[]; reviews: HourEntry[];
  contestedStudents?: string[]; clockHistory?: ClockVisit[];
}
export interface CoursePeriod { label: string; from: string; to: string }
export interface CourseTotals { onsiteMs: number; studySeconds: number | null; confirmedMs: number; pendingMs: number; reviewMs: number; reviewCount: number; incomplete: number }
export interface HourSummary {
  periods: CoursePeriod[];
  rows: { studentId: string; alias: string; grade: string; remainingMs: number | null; values: CourseTotals[] }[];
  totals: CourseTotals[];
}
export interface FeeImportRow {
  key: string; row: number; sheet: "term" | "package"; name: string; grade: string; suggestedType: FeeType;
  expiryText: string; expiresOn: string | null; balances: { column: "C" | "H" | "O"; label: string; raw: string; quantityMs: number | null }[];
  possibleStudents: string[];
}
export interface FeeImportPreview { token: string; rows: FeeImportRow[] }
export interface FeeImportChoice {
  key: string; studentId: string; requestId: string; expectedRevision: number; type: FeeType; expiresOn: string | null;
  effectiveOn: string; note: string; opening?: { column: "C" | "H" | "O"; date: string };
}

// Decimal hours typed by the user are converted once. Actual elapsed milliseconds are kept intact.
export function hoursInput(value: string): number | null {
  const text = value.trim();
  if (!/^-?\d{1,6}(?:\.\d{1,4})?$/.test(text)) return null;
  const [whole, fraction = ""] = text.replace("-", "").split(".");
  return (text.startsWith("-") ? -1 : 1) * (Number(whole) * 3600000 + Number(fraction.padEnd(4,"0")) * 360);
}
export function hoursDisplay(ms: number | null) {
  return ms === null ? "未登记" : new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 4 }).format(ms / 3600000) + " 小时";
}
