import type { ClockChange, ClockVisit, CoursePeriod, FeeChange, FeeDay, FeeImportChoice, FeeImportPreview, FeeView, HourSummary } from "./course-hours-model";
import type { BackfillLearningInput } from "./attendance-backfill";
import type { HandoverPreview, PlanningChange, PlanningWeek } from "./weekly-planning";

export const channels = {
  students: "mvp:students",
  pickStudyPlans: "plan:pick", saveStudyPlan: "plan:save", studyPlans: "plan:list",
  studyPlanSource: "plan:source", createManualPlan: "plan:manual", savePlanVersion: "plan:version",
  studyPlanBoard: "plan:board", planTasks: "plan:tasks", linkPlanTask: "plan:link-task", exportStudyPlanSource: "plan:export-source",
  history: "mvp:history",
  createStudent: "mvp:create-student",
  studentEditAvailable: "mvp:student-edit-available",
  studentEdit: "mvp:student-edit",
  saveStudentEdit: "mvp:save-student-edit",
  finishStudentEdit: "mvp:finish-student-edit",
  parentFollowUpAvailable: "mvp:parent-follow-up-available",
  parentFollowUp: "mvp:parent-follow-up",
  createParentConcern: "mvp:create-parent-concern",
  appendParentFollowUp: "mvp:append-parent-follow-up",
  officeOpenArchive:"b6:open-archive",officeHistory:"b6:history",officeBackup:"b6:backup",officeRestore:"b6:restore",officeAttach:"b6:attach",
  sopWeek:"b7a:week", sopSave:"b7a:save", sopDraft:"b7a:draft", sopImport:"b7a:import", sopExport:"b7a:export",
  copyOfficeFeedback: "b6:copy-feedback",
  copyTeachingSummary: "v071:copy-teaching-summary",
  reportDay:"report:day", reportList:"report:list", reportFacts:"report:facts", reportRecent:"report:recent",
  reportStudentReferences:"report:student-references", reportSave:"report:save", reportCopy:"report:copy",
  reportReferenceList:"report:reference-list",reportReferenceRead:"report:reference-read",
  personalDay:"personal-work:day",personalChange:"personal-work:change",
  feeView:"course-hours:fee-view",feeDay:"course-hours:day",feeSave:"course-hours:fee-save",attendanceClock:"course-hours:clock",attendanceClockBatch:"course-hours:clock-batch",
  addBackfillLearning:"course-hours:backfill-learning",
  planningWeek:"planning:week",planningChange:"planning:change",planningExport:"planning:export",
  handoverPreview:"planning:handover-preview",deleteBlankStudent:"planning:delete-blank",
  feeWorkbook:"course-hours:workbook",feeImport:"course-hours:import",courseHours:"course-hours:summary",courseHoursOutput:"course-hours:output",
  prepareOffice: "b6:prepare-office", generateOffice: "b6:generate-office", openOffice: "b6:open-office",
  studentRecordVersion: "mvp:student-record-version",
  studentRecords: "mvp:student-records",
  saveStudentRecord: "mvp:save-student-record",
  studentLifecycle: "mvp:student-lifecycle",
  studentOverview: "mvp:student-overview",
  saveStudentLifecycle: "mvp:save-student-lifecycle",
  studentWriteState: "mvp:student-write-state",
  resolveStudentWrite: "mvp:resolve-student-write",
  addLesson: "mvp:add-lesson",
  dailyContext: "b5:daily-context",
  quickLearningDraft:"b5:quick-learning-draft", saveQuickLearningDraft:"b5:save-quick-learning-draft",
  addQuickLesson: "b5:add-quick-lesson",
  learningTracking:"b5:learning-tracking",
  saveLearningTracking:"b5:save-learning-tracking",
  weeklyReview:"b5:weekly-review", saveWeeklyReview:"b5:save-weekly-review", weeklyLearningManagement:"b5:weekly-management",
  workItems: "m2b:work-items",
  searchWorkItems: "m2b:search-work-items",
  workHistory: "m2b:work-history",
  saveWorkItem: "m2b:save-work-item",
  setWorkItemStatus: "m2b:set-work-item-status",
  growthProfile: "m2c:growth-profile",
  saveGrowthProfile: "m2c:save-growth-profile",
  pickStudentIntake: "m2c:pick-student-intake",
  prepareStudentIntake: "m2c:prepare-student-intake",
  saveStudentIntake: "m2c:save-student-intake",
  studentIntakeHistory: "m2c:student-intake-history",
  exportProtection: "m2d:export",
  previewSignin: "r3:preview-signin",
  monthlySigninTemplates: "office:monthly-signin-templates",
  registerMonthlySigninTemplate: "office:register-monthly-signin-template",
  previewMonthlySignin: "office:preview-monthly-signin",
  exportMonthlySignin: "office:export-monthly-signin",
  openMonthlySigninPrintFolder: "office:open-monthly-signin-print-folder",
  exportSignin: "r3:export-signin",
  prepareBusinessExport: "m2e:prepare-export",
  writeBusinessExport: "m2e:write-export",
  cancelBusinessExport: "m2e:cancel-export",
  restoreProtection: "m2d:restore",
  activationStatus: "m2d:activation-status",
  workspaceInfo: "mvp:workspace-info",
  activateRecovery: "m2d:activate-recovery",
  returnOriginalProfile: "m2d:return-original",
  scheduleAvailable: "r2b:schedule-available",
  scheduleConfiguration: "r3:schedule-configuration",
  changeCycleSchedule: "r3:change-cycle-schedule",
  scheduleFlexWeek: "r3:schedule-flex-week",
  scheduleWeek: "r2b:schedule-week",
  schedulePlan: "r2b:schedule-plan",
  attendanceBoard: "r2b:attendance-board",
  groupedAttendance: "batch7b:grouped-attendance",
  groupedAttendanceStats: "batch7b:grouped-attendance-stats",
  groupedAttendancePending: "batch7b:grouped-attendance-pending",
  recoverGroupedAttendance: "batch7b:recover-grouped-attendance",
  changeGroupedAttendance: "batch7b:change-grouped-attendance",
  saveSchedulePlan: "r2b:save-schedule-plan",
  learningDay: "r2b:learning-day",
  applyLearningChange: "r2b:apply-learning-change",
  scheduleReceipt: "r2b:schedule-receipt",
  pendingOperation: "r2b:pending-operation",
  acknowledgeOperation: "r2b:acknowledge-operation",
} as const;

export type { WorkChange, WorkItem, WorkItemInput, WorkStatus } from "./worklog";
export type { GrowthFields, GrowthGoal, GrowthGoalInput, GrowthHistory, GrowthObservation,
  GrowthObservationInput, GrowthProfileView, GrowthSaveInput, GrowthSnapshot, GoalStatus } from "./growth-profile";

export type { IntakeConfirm, IntakeFile, IntakeHistorySummary, IntakeOutcome, IntakeReview, IntakeTarget } from "./student-intake";
import type { IntakeConfirm, IntakeFile, IntakeHistorySummary, IntakeOutcome, IntakeReview, IntakeTarget } from "./student-intake";

export interface StudentInput {
  id: string;
  alias: string;
  grade: string;
  subjects: string;
  goal: string;
  notes: string;
}

export interface LessonInput {
  id: string;
  studentId: string;
  date: string;
  subject: string;
  task: string;
  completion: string;
  assessment: string;
  nextStep: string;
}

import type { LifecycleChange, LifecycleInput, LifecycleStatus, LifecycleView } from "./student-lifecycle";
export type Student = StudentInput & { createdAt: number; lifecycleStatus?: LifecycleStatus };
export type StudentEditFields = Omit<StudentInput, "id">;
export interface StudentEditInput {
  studentId: string;
  requestId: string;
  expectedRevision: number;
  fields: StudentEditFields;
}
export interface StudentEditRecord {
  requestId: string;
  revision: number;
  changedAt: number;
  before: StudentEditFields;
  after: StudentEditFields;
}
export interface StudentEditView {
  student: Student;
  revision: number;
  history: StudentEditRecord[];
  pending: StudentEditInput | null;
}
import type { ParentConcern, ParentConcernInput, ParentFollowUp, ParentFollowUpInput, ParentFollowUpView } from "./parent-follow-up";
export type { ParentConcern, ParentConcernInput, ParentFollowUp, ParentFollowUpInput, ParentFollowUpView } from "./parent-follow-up";
import type { StudentRecord, StudentRecordInput, StudentRecordKind, StudentRecordView } from "./student-records";
export type StudentWriteCommand =
  | { kind: "concern"; input: ParentConcernInput }
  | { kind: "followUp"; input: ParentFollowUpInput }
  | { kind: "record"; input: StudentRecordInput }
  | { kind: "lifecycle"; input: LifecycleInput };
export type StudentWriteState =
  | { kind: "empty" }
  | { kind: "damaged"; requestId?: string }
  | { kind: "pending"; command: StudentWriteCommand; outcome: "saved" | "notSaved" | "unknown" };
export type StudentWriteAction = "retry" | "confirm" | "discard" | "archive";
export type Lesson = LessonInput & { createdAt: number };
export type Failure = {
  ok: false;
  code: "invalid" | "conflict" | "busy" | "failed" | "unknown" | "recovery";
  message: string;
};
export type Result<T> = { ok: true; value: T } | Failure;

import type { ProtectionResult } from "./offline-protection";
export type { ProtectionResult } from "./offline-protection";

import type { AttendancePlan, LearningBlock, LearningTaskInput, SaveAttendancePlanInput } from "./operations";
export type { AttendancePlan, LearningBlock, LearningTask, LearningTaskInput } from "./operations";

export interface ScheduleWeekInput { monday: string; studentId?: string }
export type ScheduleSaveInput = SaveAttendancePlanInput & { endAt: number; kind: AttendancePlan["kind"] };

export interface LearningDayInput {
  attendanceId: string;
  studentId: string;
}

export type AttendanceBoardStatus = "upcoming" | "unchecked" | "checked_in" | "learning" | "checked_out" | "absent" | "cancelled" | "leave";
export interface AttendanceBoardDay {
  date: string;
  flexWindows?: import("./recurring-schedule").FlexWindow[];
  entries: { plan: AttendancePlan; status: AttendanceBoardStatus }[];
}

export interface LearningDay {
  attendance: AttendancePlan;
  blocks: LearningBlock[];
  planningSources?: Record<string, Pick<import("./study-plan-model").PlanTask,"link"|"linkState">>;
}

interface LearningChangeInput extends LearningDayInput {
  id: string;
  requestId: string;
  expectedRevision: number;
}

export type LearningChange = LearningChangeInput & (
  | { command: "recordAttendance"; action: "confirm" | "checkIn" | "checkOut" | "absent" | "cancel" | "leave"; reason?: string }
  | { command: "saveLearningBlock"; plannedStart: number; plannedEnd: number; outsideAttendanceReason?: string; notes?: string }
  | { command: "saveLearningTasks"; tasks: LearningTaskInput[] }
  | { command: "recordLearningOutcome"; action: "start" | "finish" | "cancel" }
  | { command: "recordTaskOutcome"; taskId: string; status: "in_progress" | "done" | "skipped"; resultNotes?: string }
);

export interface ScheduleReceiptInput {
  command: "saveAttendancePlan" | LearningChange["command"];
  requestId: string;
  id: string;
  studentId: string;
  expectedRevision: number;
}

export interface ScheduleReceipt { revision: number; savedAt: number }
export type OperationCommand = (ScheduleSaveInput & { command: "saveAttendancePlan" }) | LearningChange;
export type PendingOperationState =
  | { kind: "empty" }
  | { kind: "pending"; command: OperationCommand }
  | { kind: "damaged"; descriptor?: ScheduleReceiptInput };

export interface WorkspaceInfo {
  capacity?: import("./backup-capacity").BackupCapacity;
  mode: "production" | "synthetic";
  backupFormat: 1 | 2 | null;
}

export interface WorkspaceApi {
  pickStudyPlans(): Promise<Result<import("./study-plan-model").PlanPickResult[]>>;
  saveStudyPlan(input: {token:string; studentId:string; confirmed:boolean; fields:import("./study-plan-model").PlanDraft}): Promise<Result<{id:string;duplicate:boolean}>>;
  createManualPlan(input:{studentId:string; id:string;fields:import("./study-plan-model").PlanDraft}): Promise<Result<string>>;
  savePlanVersion(input:import("./study-plan-model").PlanVersionInput): Promise<Result<import("./study-plan-model").PlanVersion>>;
  studyPlanBoard(date:string):Promise<Result<import("./study-plan-model").PlanBoardData>>;
  planTasks(studentId:string): Promise<Result<import("./study-plan-model").PlanTask[]>>;
  linkPlanTask(input:import("./study-plan-model").PlanLinkInput): Promise<Result<import("./study-plan-model").PlanTaskLink>>;
  studyPlans(studentId: string): Promise<Result<import("./study-plan-model").PlanRecord[]>>;
  studyPlanSource(studentId:string,id:string): Promise<Result<{metadata: import("./study-plan-model").PlanSource;cells:import("./study-plan-model").PlanSourceCell[]}>>;
  exportStudyPlanSource(studentId:string,id:string): Promise<Result<string|null>>;
  monthlySigninTemplates(): Promise<Result<import("./signin-calendar").SigninTemplateVersion[]>>;
  registerMonthlySigninTemplate(kind:import("./signin-calendar").SigninKind):Promise<Result<import("./signin-calendar").SigninTemplateVersion|null>>;
  previewMonthlySignin(input:import("./signin-calendar").MonthlySigninInput):Promise<Result<import("./signin-calendar").MonthlySigninBlock[]>>;
  exportMonthlySignin(input:{input:import("./signin-calendar").MonthlySigninInput;
    blocks:{id:string;key:string;sheets?:string[];changes:import("./signin-calendar").SigninChange[]}[];
    teacher:string;phones:Record<string,string>;versions:Partial<Record<import("./signin-calendar").SigninKind,string>>}):
    Promise<Result<import("./signin-calendar").MonthlySigninResult|null>>;
  openMonthlySigninPrintFolder():Promise<Result<null>>;
  previewSignin(input: import("./signin-calendar").SigninInput): Promise<Result<{preview: import("./signin-calendar").SigninPreview; key: string}>>;
  exportSignin(input: {input: import("./signin-calendar").SigninInput; key: string; changes: import("./signin-calendar").SigninChange[]; archive?:boolean; teacher: string; phones?: Record<string,string>}): Promise<Result<import("./signin-calendar").SigninResult | null>>;
  prepareBusinessExport(input: {includeSourceText: boolean}): Promise<Result<import("./business-export").BusinessExportPreview>>;
  writeBusinessExport(token: string): Promise<Result<import("./business-export").BusinessExportResult | null>>;
  cancelBusinessExport(token: string): Promise<Result<null>>;
  workspaceInfo(): Promise<Result<WorkspaceInfo>>;
  learningDay(input: LearningDayInput): Promise<Result<LearningDay>>;
  applyLearningChange(input: LearningChange): Promise<Result<AttendancePlan | LearningBlock>>;
  scheduleReceipt(input: ScheduleReceiptInput): Promise<Result<ScheduleReceipt | null>>;
  pendingOperation(): Promise<Result<PendingOperationState>>;
  acknowledgeOperation(requestId: string, reviewed?: boolean): Promise<Result<null>>;
  scheduleAvailable(): Promise<Result<boolean>>;
  scheduleConfiguration(): Promise<Result<import("./recurring-schedule").ScheduleConfiguration>>;
  changeCycleSchedule(input: import("./recurring-schedule").CycleCommand): Promise<Result<import("./recurring-schedule").CycleResult>>;
  scheduleFlexWeek(input: ScheduleWeekInput): Promise<Result<import("./recurring-schedule").FlexWindow[]>>;
  scheduleWeek(input: ScheduleWeekInput): Promise<Result<AttendancePlan[]>>;
  attendanceBoard(): Promise<Result<AttendanceBoardDay>>;
  groupedAttendance(week:string): Promise<Result<import("./group-attendance").GroupView>>;
  groupedAttendanceStats(from:string,to:string,studentId?:string): Promise<Result<import("./group-attendance").GroupFacts>>;
  groupedAttendancePending():Promise<Result<import("./group-attendance-journal").GroupPending>>;
  recoverGroupedAttendance(action:"archive-unpublished"|"verify-original"):Promise<Result<null>>;
  changeGroupedAttendance(commands:import("./group-attendance").GroupCommand[]):
    Promise<Result<Result<import("./group-attendance").GroupResult>[]>>;
  schedulePlan(id: string): Promise<Result<AttendancePlan | null>>;
  saveSchedulePlan(input: ScheduleSaveInput): Promise<Result<AttendancePlan>>;
  exportProtection(): Promise<Result<ProtectionResult | null>>;
  restoreProtection(): Promise<Result<ProtectionResult | null>>;
  activationStatus(): Promise<Result<{ active: string | null; pending: boolean; location: string; lastSuccessfulBackupAt: string | null }>>;
  activateRecovery(): Promise<Result<boolean>>;
  returnOriginalProfile(): Promise<Result<boolean>>;
  students(): Promise<Result<Student[]>>;
  history(studentId: string): Promise<Result<Lesson[]>>;
  createStudent(input: StudentInput): Promise<Result<Student>>;
  studentEditAvailable(): Promise<Result<boolean>>;
  studentEdit(studentId: string): Promise<Result<StudentEditView>>;
  saveStudentEdit(input: StudentEditInput): Promise<Result<StudentEditRecord>>;
  finishStudentEdit(input: Pick<StudentEditInput, "studentId" | "requestId"> & { discard?: boolean }): Promise<Result<null>>;
  parentFollowUpAvailable(): Promise<Result<boolean>>;
  parentFollowUp(studentId: string): Promise<Result<ParentFollowUpView>>;
  createParentConcern(input: ParentConcernInput): Promise<Result<ParentConcern>>;
  appendParentFollowUp(input: ParentFollowUpInput): Promise<Result<ParentFollowUp>>;
  studentWriteState(): Promise<Result<StudentWriteState>>;
  resolveStudentWrite(action: StudentWriteAction, requestId?: string): Promise<Result<null>>;
  prepareOffice(input: import("./teaching-office-model").OfficeInput):Promise<Result<import("./teaching-office-model").OfficePreview|null>>;
  generateOffice(input: import("./teaching-office-model").OfficeWrite):Promise<Result<import("./teaching-office-model").OfficeGenerated[]|null>>;
  officeOpenArchive(id:string):Promise<Result<null>>;
  officeHistory():Promise<Result<import("./teaching-office-model").OfficeArchiveView>>;
  sopWeek(week:string):Promise<Result<import("./sop-model").SopWeek>>;
  sopSave(change:import("./sop-model").SopChange):Promise<Result<null>>;
  sopDraft(week:string):Promise<Result<import("./sop-model").SopDraft>>;
  sopImport():Promise<Result<import("./sop-model").SopTemplateImport|null>>;
  sopExport():Promise<Result<string|null>>;
  officeBackup():Promise<Result<{path:string;files:number;sha256:string;excludedPending:number}|null>>;
  officeRestore():Promise<Result<{records:number;templates:number;excludedPending:number}|null>>;
  officeAttach(id:string,mode:"final"|"relink"):Promise<Result<true|null>>;
  copyOfficeFeedback(text:string):Promise<Result<null>>;
  copyTeachingSummary(text:string):Promise<Result<null>>;
  reportDay(date:string):Promise<Result<import("./daily-report-model").ReportDay>>;
  reportList(from:string,to:string):Promise<Result<import("./daily-report-model").ReportListing[]>>;
  reportFacts(date:string):Promise<Result<import("./daily-report-model").ReportFacts>>;
  reportRecent(date:string,type:import("./daily-report-model").ReportType):Promise<Result<import("./daily-report-model").ReportRevision|null>>;
  reportStudentReferences(date:string,studentId:string):Promise<Result<import("./daily-report-model").ReportCandidate[]>>;
  reportReferenceList(from:string,to:string):Promise<Result<Omit<import("./daily-report-model").ReportReference,"body">[]>>;
  reportReferenceRead(id:string):Promise<Result<import("./daily-report-model").ReportReference>>;
  personalDay(date:string):Promise<Result<import("./personal-work-model").PersonalDay>>;
  personalChange(input:import("./personal-work-model").PersonalWorkRequest):Promise<Result<null>>;
  feeView(studentId:string):Promise<Result<FeeView>>;
  feeDay(date:string):Promise<Result<FeeDay>>;
  feeSave(input:FeeChange):Promise<Result<FeeView>>;
  attendanceClock(input:ClockChange):Promise<Result<ClockVisit>>;
  attendanceClockBatch(input:ClockChange[]):Promise<Result<ClockVisit[]>>;
  addBackfillLearning(input:BackfillLearningInput):Promise<Result<Lesson>>;
  planningWeek(week:string):Promise<Result<PlanningWeek>>;
  planningChange(input:PlanningChange):Promise<Result<AttendancePlan>>;
  planningExport(week:string,students:string[],mode:"copy"|"xlsx"):Promise<Result<string|null>>;
  handoverPreview(studentId:string):Promise<Result<HandoverPreview>>;
  deleteBlankStudent(studentId:string,confirmation:string):Promise<Result<null>>;
  feeWorkbook():Promise<Result<FeeImportPreview|null>>;
  feeImport(token:string,choices:FeeImportChoice[]):Promise<Result<number>>;
  courseHours(input:{periods:CoursePeriod[];studentId?:string}):Promise<Result<HourSummary>>;
  courseHoursOutput(input:{periods:CoursePeriod[];studentId?:string},mode:"copy"|"xlsx"):Promise<Result<string|null>>;
  reportSave(input:import("./daily-report-model").ReportSave):Promise<Result<import("./daily-report-model").ReportSettings|import("./daily-report-model").ReportRevision|import("./daily-report-model").ReportReference>>;
  reportCopy(text:string):Promise<Result<null>>;
  openOffice(token:string, id:string):Promise<Result<null>>;
  studentRecordVersion(): Promise<Result<number>>;
  studentRecords(kind: StudentRecordKind, studentId: string): Promise<Result<StudentRecordView>>;
  saveStudentRecord(input: StudentRecordInput): Promise<Result<StudentRecord>>;
  studentLifecycle(studentId: string): Promise<Result<LifecycleView>>;
  studentOverview(studentId: string): Promise<Result<import("./student-overview").StudentOverviewData>>;
  saveStudentLifecycle(input: LifecycleInput): Promise<Result<LifecycleChange>>;
  addLesson(input: LessonInput): Promise<Result<Lesson>>;
  quickLearningDraft(studentId:string):Promise<Result<import("./learning-daily").DailyInput|null>>;
  saveQuickLearningDraft(studentId:string,input:import("./learning-daily").DailyInput|null):Promise<Result<null>>;
  dailyContext(studentId:string,date:string): Promise<Result<import("./learning-daily").DailyContext>>;
  addQuickLesson(input:import("./learning-daily").DailyInput): Promise<Result<Lesson>>;
  learningTracking(studentId:string):Promise<Result<import("./learning-tracking").TrackingView>>;
  saveLearningTracking(input:import("./learning-tracking").TrackingInput):Promise<Result<import("./learning-tracking").TrackingRecord>>;
  weeklyReview(studentId:string,range:import("./learning-week-review").ReviewRange):Promise<Result<import("./learning-week-review").ReviewView>>;
  saveWeeklyReview(input:import("./learning-week-review").ReviewSave):Promise<Result<import("./learning-week-review").ReviewSnapshot>>;
  weeklyLearningManagement(input:import("./learning-week-overview").WeeklyManagementQuery):Promise<Result<import("./learning-week-overview").WeeklyManagementView>>;
  workItems(today: string): Promise<Result<import("./worklog").WorkItem[]>>;
  searchWorkItems(from: string, to: string, query?: string): Promise<Result<import("./worklog").WorkItem[]>>;
  workHistory(id: string): Promise<Result<import("./worklog").WorkChange[]>>;
  saveWorkItem(input: import("./worklog").WorkItemInput): Promise<Result<import("./worklog").WorkItem>>;
  setWorkItemStatus(id: string, status: import("./worklog").WorkStatus): Promise<Result<import("./worklog").WorkItem>>;
  pickStudentIntake(): Promise<Result<IntakeFile[]>>;
  prepareStudentIntake(token: string, target?: IntakeTarget): Promise<Result<IntakeReview>>;
  saveStudentIntake(input: IntakeConfirm): Promise<Result<IntakeOutcome>>;
  studentIntakeHistory(studentId: string): Promise<Result<IntakeHistorySummary>>;
  growthProfile(studentId: string): Promise<Result<import("./growth-profile").GrowthProfileView>>;
  saveGrowthProfile(input: import("./growth-profile").GrowthSaveInput): Promise<Result<import("./growth-profile").GrowthProfileView>>;
}
