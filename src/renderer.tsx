import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import type { LearningDayInput, Lesson, LessonInput, Student, StudentInput, WorkspaceApi, WorkspaceInfo } from "./contracts";
import { GrowthProfilePanel } from "./GrowthProfilePanel";
import { WorkLogPanel } from "./WorkLogPanel";
import { AttendanceBoard, AttendanceOverview, useTodayAttendance } from "./AttendanceBoard";
import { GroupAttendancePanel } from "./GroupAttendancePanel";
import { StudentFeePanel } from "./CourseHoursPanel";
import { WeeklySchedulePanel } from "./WeeklySchedulePanel";
import { DataProtectionPanel } from "./DataProtectionPanel";
import { BusinessExportPanel } from "./BusinessExportPanel";
import { StudentIntakePanel } from "./StudentIntakePanel";
import { StudyPlanBoard } from "./StudyPlanBoard";
import { StudyPlanStudentPanel } from "./StudyPlanStudentPanel";
import { StudyPlanImportPanel } from "./StudyPlanImportPanel";
import "./study-plans.css";
import { StudentDetail } from "./StudentDetail";
import { QuickLearningPanel } from "./QuickLearningPanel";
import { LearningTrackingPanel } from "./LearningTrackingPanel";
import { WeeklyReviewPanel } from "./WeeklyReviewPanel";
import { WeeklyLearningManagement,type LearningJump } from "./WeeklyLearningManagement";
import { StudentEditPanel } from "./StudentEditPanel";
import { ParentFollowUpPanel } from "./ParentFollowUpPanel";
import { TrainingForPlan } from "./TrainingForPlan";
import { ScoreTrend } from "./ScoreTrend";
import { StudentWriteRecoveryPanel, type StudentWriteResolution } from "./StudentWriteRecoveryPanel";
import { StudentRecordsPanel } from "./StudentRecordsPanel";
import { StudentLifecyclePanel } from "./StudentLifecyclePanel";
import { StudentOverview } from "./StudentOverview";
import { lifecycleLabels, type LifecycleChange, type LifecycleStatus } from "./student-lifecycle";
import { studentRecordDefinitions, type StudentRecordKind } from "./student-records";
import { TeachingOfficePanel, type OfficeSection } from "./TeachingOfficePanel";
import { SopPanel } from "./SopPanel";
import { DailyReportPanel } from "./DailyReportPanel";
import { gradeKey, groupByGrade, type GradeKey } from "./grade-groups";
import type { SopLink } from "./sop-model";
import "./styles.css";

declare global {
  interface Window {
    supervisorWorkspace: WorkspaceApi;
    profileSwitchReady?: (freeze: boolean) => boolean;
    profileSwitchCancel?: () => void;
  }
}

type Command = { kind: "student"; input: StudentInput } | { kind: "lesson"; input: LessonInput };
type Notice = { type: "success" | "failure" | "pending"; message: string };
type History = { studentId: string; refresh: number; rows?: Lesson[]; error?: string };

function hasUncontrolledDraft(): boolean {
  return Array.from(document.querySelectorAll<HTMLFormElement>("[data-profile-switch-form]")).some(form =>
    Array.from(form.elements).some(field => {
      if (field instanceof HTMLSelectElement) {
        const original = Array.from(field.options).find(option => option.defaultSelected) ?? field.options[0];
        return field.value !== (original?.value ?? "");
      }
      if (field instanceof HTMLInputElement) {
        return field.type === "checkbox" || field.type === "radio"
          ? field.checked !== field.defaultChecked : field.value !== field.defaultValue;
      }
      return field instanceof HTMLTextAreaElement && field.value !== field.defaultValue;
    }));
}

function today(): string {
  const date = new Date();
  return [String(date.getFullYear()), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}

function StudentForm({ disabled, submit }: { disabled: boolean; submit: (input: StudentInput) => void }) {
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    submit({
      id: crypto.randomUUID(), alias: String(fields.get("alias")), grade: String(fields.get("grade")),
      subjects: String(fields.get("subjects")), goal: String(fields.get("goal")), notes: String(fields.get("notes")),
    });
  }

  return <section className="panel" aria-labelledby="new-student">
    <h1 id="new-student">新建学生档案</h1>
    <form data-profile-switch-form onSubmit={onSubmit}>
      <fieldset disabled={disabled}>
        <div className="field-grid">
          <label>学生代号<input name="alias" maxLength={40} required placeholder="例如 虚构学员·小岚" autoFocus /></label>
          <label>年级<input name="grade" maxLength={30} required placeholder="例如 七年级" /></label>
          <label className="wide">学科<input name="subjects" maxLength={100} required placeholder="例如 数学、语文" /></label>
          <label className="wide">学习目标<textarea name="goal" maxLength={300} rows={2} /></label>
          <label className="wide">备注<textarea name="notes" maxLength={500} rows={2} /></label>
        </div>
        <button className="primary" type="submit">保存档案</button>
      </fieldset>
    </form>
  </section>;
}

function LessonForm({ student, disabled, submit }: {
  student: Student; disabled: boolean; submit: (input: LessonInput) => void;
}) {
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    submit({
      id: crypto.randomUUID(), studentId: student.id, date: String(fields.get("date")),
      subject: String(fields.get("subject")), task: String(fields.get("task")),
      completion: String(fields.get("completion")), assessment: String(fields.get("assessment")),
      nextStep: String(fields.get("nextStep")),
    });
  }

  return <section className="panel" aria-labelledby="add-lesson">
    <h2 id="add-lesson">添加学习记录</h2>
    <form data-profile-switch-form onSubmit={onSubmit}>
      <fieldset disabled={disabled}>
        <div className="field-grid">
          <label>日期<input name="date" type="date" min="0001-01-01" max="9999-12-31" defaultValue={today()} required /></label>
          <label>学科<input name="subject" maxLength={40} required defaultValue={student.subjects.split(/[、,，]/)[0].trim().slice(0, 40)} /></label>
          <label className="wide">学习任务<textarea name="task" maxLength={500} rows={2} required /></label>
          <label className="wide">实际完成情况<textarea name="completion" maxLength={500} rows={2} required /></label>
          <label className="wide">测验与观察<textarea name="assessment" maxLength={500} rows={2} /></label>
          <label className="wide">下一步建议<textarea name="nextStep" maxLength={500} rows={2} /></label>
        </div>
        <button className="primary" type="submit">保存学习记录</button>
      </fieldset>
    </form>
  </section>;
}

function HistoryView({ history, reload }: { history?: History; reload: () => void }) {
  return <section className="panel history" aria-labelledby="learning-history">
    <h2 id="learning-history">学习历史</h2>
    {history?.error ? <div className="notice failure" role="alert">
      读取失败。{history.error} <button className="secondary" onClick={reload}>重新读取</button>
    </div> : !history?.rows ? <p role="status" className="muted">正在读取学习历史…</p>
      : history.rows.length === 0 ? <p className="muted">还没有学习记录。保存后可在这里查看。</p>
        : <ol className="lesson-list">{history.rows.map(lesson => <li key={lesson.id} id={"student-source-history-" + lesson.id} tabIndex={-1}>
          <div className="lesson-heading"><h3>{lesson.subject}</h3><time dateTime={lesson.date}>{lesson.date}</time></div>
          <dl>
            <div><dt>学习任务</dt><dd>{lesson.task}</dd></div>
            <div><dt>实际完成</dt><dd>{lesson.completion}</dd></div>
            {lesson.assessment && <div><dt>测验与观察</dt><dd>{lesson.assessment}</dd></div>}
            {lesson.nextStep && <div><dt>下一步</dt><dd>{lesson.nextStep}</dd></div>}
          </dl>
        </li>)}</ol>}
  </section>;
}

function App() {
  const api = window.supervisorWorkspace;
  const [workspaceInfo, setWorkspaceInfo] = useState<WorkspaceInfo>();
  useEffect(() => {
    let mounted = true;
    function readInfo(){
      void api.workspaceInfo().then(reply => {if(mounted&&reply.ok)setWorkspaceInfo(reply.value);}).catch(()=>undefined);
    }
    readInfo();
    const timer=window.setInterval(readInfo,60_000);
    return ()=>{mounted=false;window.clearInterval(timer);};
  }, [api]);
  const [students, setStudents] = useState<Student[]>();
  const [scheduleEnabled, setScheduleEnabled] = useState<boolean>();
  const [page, setPage] = useState<"schedule" | "board" | "group-attendance" | "students" | "plan-board" | "learning-board" | "teaching-office" | "sop" | "daily-report">("schedule");
  const [officeSection,setOfficeSection]=useState<{section:OfficeSection}>();
  const [protectionOpen, setProtectionOpen] = useState(false);
  const [protectionBusy, setProtectionBusy] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [studentFilter, setStudentFilter] = useState("");
  const [groupStudent,setGroupStudent]=useState<string>();
  const [rosterStatus, setRosterStatus] = useState<LifecycleStatus | "all">("active");
  const [collapsedGrades,setCollapsedGrades]=useState<Set<GradeKey>>(()=>new Set());
  const [learning, setLearning] = useState<LearningDayInput & { focusTaskId?: string }>();
  const learningLeaveGuard = useRef<() => boolean>(null);
  const attendance = useTodayAttendance(api, scheduleEnabled === true);
  const [studentEditEnabled, setStudentEditEnabled] = useState(false);
  const [studentWriteRefresh, setStudentWriteRefresh] = useState(0);
  const [writeResolution, setWriteResolution] = useState<StudentWriteResolution>();
  const refreshStudentWrites = useCallback(() => setStudentWriteRefresh(value => value + 1), []);
  const [studentRecordVersion, setStudentRecordVersion] = useState(0);
  const [planImportOpen,setPlanImportOpen]=useState(false);
  const [quick,setQuick]=useState<{studentId:string;attendanceId?:string;date?:string}>();
  const quickStudent=students?.find(student=>student.id===quick?.studentId);
  function openQuick(studentId:string,attendanceId?:string,date?:string){if(quick)return;setQuick({studentId,attendanceId,date});requestAnimationFrame(()=>document.querySelector(".quick-learning")?.scrollIntoView());}
  const [planRefresh,setPlanRefresh]=useState(0);
  const [queueEdit,setQueueEdit]=useState({dirty:false,busy:false});
  const queueActivity=useCallback((dirty:boolean,busy:boolean)=>setQueueEdit(old=>old.dirty===dirty&&old.busy===busy?old:{dirty,busy}),[]);
  const [weekJump,setWeekJump]=useState<{studentId:string;section:"history"|"learning-tracking"|"score"|"work"|"parent";recordId?:string;sequence:number}>();
  const [reviewEdit,setReviewEdit]=useState({dirty:false,busy:false});
  const reviewActivity=useCallback((dirty:boolean,busy:boolean)=>setReviewEdit(old=>old.dirty===dirty&&old.busy===busy?old:{dirty,busy}),[]);
  const [unitEdit,setUnitEdit]=useState({dirty:false,busy:false});
  const unitActivity=useCallback((dirty:boolean,busy:boolean)=>setUnitEdit(old=>old.dirty===dirty&&old.busy===busy?old:{dirty,busy}),[]);
  const [planEdit,setPlanEdit]=useState({dirty:false,busy:false});
  const planActivity=useCallback((dirty:boolean,busy:boolean)=>setPlanEdit(old=>old.dirty===dirty&&old.busy===busy?old:{dirty,busy}),[]);
  const [recordActivity, setRecordActivity] = useState<Partial<Record<StudentRecordKind, { dirty: boolean; busy: boolean }>>>({});
  const [feeActivity,setFeeActivity]=useState({dirty:false,busy:false});
  const onRecordActivity = useCallback((kind: StudentRecordKind, dirty: boolean, busy: boolean) => {
    setRecordActivity(old => old[kind]?.dirty === dirty && old[kind]?.busy === busy ? old : { ...old, [kind]: { dirty, busy } });
  }, []);
  const [parentFollowUpEnabled, setParentFollowUpEnabled] = useState(false);
  const [profileReturn, setProfileReturn] = useState<"schedule" | "board" | "group-attendance" | "plan-board" | "learning-board">();
  const [planJump,setPlanJump]=useState<{studentId:string;id?:string;revision?:number;sequence:number}>();
  const entry = useRef<{ trigger: HTMLButtonElement; scroll: number }>(null);
  const scheduleNav = useRef<HTMLButtonElement>(null);
  const [activeId, setActiveId] = useState<string>();
  const [creating, setCreating] = useState(false);
  const [listError, setListError] = useState("");
  const [history, setHistory] = useState<History>();
  const [listRefresh, setListRefresh] = useState(0);
  const [historyRefresh, setHistoryRefresh] = useState(0);
  const [formVersion, setFormVersion] = useState(0);
  const [pending, setPending] = useState<Command>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>();
  const [lifecycleDirty, setLifecycleDirty] = useState(false);
  const [lifecycleBusy, setLifecycleBusy] = useState(false);
  const lifecycleActivity = useCallback((dirty: boolean, working: boolean) => {
    setLifecycleDirty(dirty); setLifecycleBusy(working);
  }, []);
  function updateLifecycle(change: LifecycleChange) {
    setStudents(previous => previous?.map(student => student.id === change.studentId ? { ...student, lifecycleStatus: change.status } : student));
  }
  const [growthDirty, setGrowthDirty] = useState(false);
  const [growthBusy, setGrowthBusy] = useState(false);
  const [studentEditDirty, setStudentEditDirty] = useState(false);
  const [studentEditBusy, setStudentEditBusy] = useState(false);
  const [parentFollowUpDirty, setParentFollowUpDirty] = useState(false);
  const [parentFollowUpBusy, setParentFollowUpBusy] = useState(false);
  const [intakeOpen, setIntakeOpen] = useState(false);
  const [intakeBusy, setIntakeBusy] = useState(false);
  const inFlight = useRef(false);

  useEffect(() => {
    let current = true;
    api.scheduleAvailable().then(result => {
      if (current) setScheduleEnabled(result.ok && result.value);
    }).catch(() => { if (current) setScheduleEnabled(false); });
    api.studentEditAvailable().then(result => {
      if (current && result.ok) setStudentEditEnabled(result.value);
    }).catch(() => {});
    api.studentRecordVersion().then(result => {
      if (current && result.ok) {
        setStudentRecordVersion(result.value);
        if(result.value>=17)setPage(old=>old==="schedule"?"sop":old);
      }
    }).catch(() => {});
    api.parentFollowUpAvailable().then(result => {
      if (current && result.ok) setParentFollowUpEnabled(result.value);
    }).catch(() => {});
    return () => { current = false; };
  }, [api]);

  useEffect(() => {
    let current = true;
    setListError("");
    api.students().then(result => {
      if (!current) return;
      if (!result.ok) { setListError(result.message); return; }
      setStudents(result.value);
      setActiveId(previous => result.value.some(student => student.id === previous) ? previous :
        groupByGrade(result.value.filter(student=>(student.lifecycleStatus??"active")==="active"))[0]?.students[0].id);
    }).catch(() => { if (current) setListError("无法读取本地档案，请重试。"); });
    return () => { current = false; };
  }, [api, listRefresh]);

  useEffect(() => {
    if (!activeId) return;
    const studentId = activeId;
    let current = true;
    api.history(studentId).then(result => {
      if (!current) return;
      if (!result.ok) { setHistory({ studentId, refresh: historyRefresh, error: result.message }); return; }
      if (result.value.some(lesson => lesson.studentId !== studentId)) {
        setHistory({ studentId, refresh: historyRefresh, error: "学习记录与当前学生不一致。" });
        return;
      }
      setHistory({ studentId, refresh: historyRefresh, rows: result.value });
    }).catch(() => {
      if (current) setHistory({ studentId, refresh: historyRefresh, error: "无法读取本地历史，请重试。" });
    });
    return () => { current = false; };
  }, [activeId, api, historyRefresh]);

  function confirm(row: Student | Lesson) {
    if ("studentId" in row) {
      setHistoryRefresh(value => value + 1);
    } else {
      setStudents(previous => [row, ...(previous ?? []).filter(student => student.id !== row.id)]);
      setActiveId(row.id);
      setRosterStatus("active");
      setCreating(false);
    }
    setFormVersion(value => value + 1);
    setPending(undefined);
    setNotice({ type: "success", message: "studentId" in row ? "学习记录已保存到本机。" : "学生档案已保存到本机。" });
  }

  async function save(command: Command) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setNotice({ type: "pending", message: "正在等待 SQLite 确认保存…" });
    try {
      const result = command.kind === "student" ? await api.createStudent(command.input) : await api.addLesson(command.input);
      if (result.ok) {
        confirm(result.value);
      } else if (result.code === "unknown" || (pending && result.code !== "conflict")) {
        setPending(command);
        setNotice({ type: "pending", message: "保存结果待确认。" + result.message });
      } else {
        setPending(undefined);
        setNotice({ type: "failure", message: "保存未完成。" + result.message });
      }
    } catch {
      setPending(command);
      setNotice({ type: "pending", message: "保存结果待确认。可核对本地记录或重试同一请求。" });
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function checkPending() {
    if (!pending || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      const result = pending.kind === "student" ? await api.students() : await api.history(pending.input.studentId);
      if (result.ok) {
        const row = result.value.find(item => item.id === pending.input.id);
        if (row && Object.entries(pending.input).every(([key, value]) => Reflect.get(row, key) === value.trim())) {
          confirm(row);
          return;
        }
      }
      setNotice({ type: "pending", message: "尚未从本机确认保存。你可以重试同一请求。" });
    } catch {
      setNotice({ type: "pending", message: "读取失败，保存结果仍待确认。" });
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  const active = students?.find(student => student.id === activeId);
  const activeGrade=active&&gradeKey(active.grade);
  useEffect(()=>{
    if(!activeGrade)return;
    setCollapsedGrades(previous=>{
      if(!previous.has(activeGrade))return previous;
      const next=new Set(previous);next.delete(activeGrade);return next;
    });
  },[activeGrade,activeId]);
  const visibleHistory = history?.studentId === active?.id && history?.refresh === historyRefresh ? history : undefined;
  const locked = busy || pending !== undefined;
  const editorBusy = queueEdit.busy || reviewEdit.busy || unitEdit.busy || planEdit.busy || lifecycleBusy || growthBusy || studentEditBusy || parentFollowUpBusy || feeActivity.busy || Object.values(recordActivity).some(activity => activity.busy);
  useLayoutEffect(() => {
    window.profileSwitchReady = freeze => {
      if (locked || editorBusy || intakeOpen || intakeBusy || learning || lifecycleDirty || growthDirty || studentEditDirty ||
          parentFollowUpDirty || Object.values(recordActivity).some(activity => activity.dirty) ||
          document.querySelector("[data-profile-switch-draft]") || hasUncontrolledDraft()) return false;
      if (freeze) document.body.inert = true;
      return true;
    };
    window.profileSwitchCancel = () => { document.body.inert = false; };
    return () => { delete window.profileSwitchReady; delete window.profileSwitchCancel; };
  });
  const showStudentForm = students && (creating || students.length === 0);
  const rosterStudents = students?.filter(student => rosterStatus === "all" || (student.lifecycleStatus ?? "active") === rosterStatus);
  const rosterGroups=groupByGrade(rosterStudents??[]);

  function canLeaveStudentDrafts(): boolean {
    if (editorBusy) return false;
    if ((reviewEdit.dirty || unitEdit.dirty || planEdit.dirty || lifecycleDirty || growthDirty || studentEditDirty || parentFollowUpDirty || feeActivity.dirty || Object.values(recordActivity).some(activity => activity.dirty)) &&
        !window.confirm("学生档案有未保存输入，确定离开并放弃吗？")) return false;
    setPlanEdit({dirty:false,busy:false});
    setUnitEdit({dirty:false,busy:false});
    setReviewEdit({dirty:false,busy:false});
    setLifecycleDirty(false);
    setGrowthDirty(false);
    setStudentEditDirty(false);
    setParentFollowUpDirty(false);
    return true;
  }

  const showingWorkspace = scheduleEnabled === false || page === "students";

  function restoreEntry() {
    const origin = entry.current;
    entry.current = null;
    requestAnimationFrame(() => {
      window.scrollTo(0, origin?.scroll ?? 0);
      const control = origin?.trigger;
      (control?.isConnected && !control.disabled && control.getClientRects().length ? control : scheduleNav.current)
        ?.focus({ preventScroll: true });
    });
  }

  function openLearning(target: LearningDayInput, trigger: HTMLButtonElement, focusTaskId?: string) {
    entry.current = { trigger, scroll: window.scrollY };
    setLearning({ ...target, focusTaskId });
    requestAnimationFrame(() => {
      window.scrollTo(0, 0);
      document.getElementById("learning-day-title")?.focus({ preventScroll: true });
    });
  }

  function closeLearning() {
    setLearning(undefined);
    attendance.reload();
    setPlanRefresh(n=>n+1);
    restoreEntry();
  }

  function openLinkedStudent(studentId: string, origin: "schedule" | "board" | "group-attendance" | "plan-board" | "learning-board", trigger: HTMLButtonElement): boolean {
    if (!students?.some(student => student.id === studentId) || locked || editorBusy || intakeOpen) return false;
    if ((studentId !== activeId || creating) && !canLeaveStudentDrafts()) return false;
    entry.current = { trigger, scroll: window.scrollY };
    setActiveId(studentId);
    if(origin!=="plan-board")setPlanJump(undefined);
    if(origin!=="learning-board")setWeekJump(undefined);
    setCreating(false);
    setNotice(undefined);
    setProfileReturn(origin);
    setPage("students");
    requestAnimationFrame(() => {
      document.getElementById("student-detail-heading")?.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    });
    return true;
  }

  function jumpFromLearning(studentId:string,target:LearningJump,trigger:HTMLButtonElement){
    if(editorBusy||locked||intakeOpen)return;
    if((target.kind==="visit"||target.kind==="task")&&target.attendanceId){
      openLearning({studentId,attendanceId:target.attendanceId},trigger,target.kind==="task"?target.id:undefined);
      return;
    }
    if(!openLinkedStudent(studentId,"learning-board",trigger))return;
    setWeekJump(undefined);
    if(target.kind==="plan"){setPlanJump(old=>({studentId,id:target.id,revision:target.revision,sequence:(old?.sequence??0)+1}));return;}
    const section=target.kind==="score"?"score":target.kind==="unit"?"learning-tracking":target.kind==="work"?"work":target.kind==="student"?undefined:"history";
    if(section)setWeekJump(old=>({studentId,section,recordId:target.id,sequence:(old?.sequence??0)+1}));
  }

  function returnToOrigin() {
    if (!profileReturn) return;
    setPage(profileReturn);
    setWeekJump(undefined);
    setProfileReturn(undefined);
    restoreEntry();
  }

  function navigate(next: typeof page) {
    if (learning) {
      if (!learningLeaveGuard.current?.()) return;
      if (page === next) { closeLearning(); return; }
      setLearning(undefined);
      attendance.reload();
    } else if (next === page) {
      return;
    }
    if (next === profileReturn) { returnToOrigin(); return; }
    entry.current = null;
    setProfileReturn(undefined);
    setPage(next);
    requestAnimationFrame(() => window.scrollTo(0, 0));
  }

  function followSopLink(target:SopLink) {
    if(locked||editorBusy||intakeOpen)return;
    if(target==="plan"){navigate("plan-board");return;}
    if(target==="review"){navigate("learning-board");return;}
    if(target==="attendance"){setGroupStudent(undefined);navigate("group-attendance");return;}
    if(target==="office"||target==="signin"||target==="archive"){
      setOfficeSection({section:target==="office"?"generate":target});
      navigate("teaching-office");return;
    }
    if(target==="parent"||target==="work"){
      navigate("students");
      if(target==="parent"&&active)setWeekJump(old=>({studentId:active.id,section:"parent",sequence:(old?.sequence??0)+1}));
      if(target==="work")requestAnimationFrame(()=>requestAnimationFrame(()=>document.getElementById("worklog-heading")?.scrollIntoView()));
    }
  }

  return <main className="shell" data-ui>
    <header className="masthead">
      <div className="brand"><span className="brand-mark" aria-hidden="true" /><strong>督学工作台</strong></div>
      <div className="workspace-navigation">
        <span className="scope">{workspaceInfo?.mode === "production" ? "正式档案 · 本机离线" :
          workspaceInfo?.mode === "synthetic" ? "合成验收 · 仅用虚构学生" : "档案模式待确认"}</span>
        <nav className="workspace-primary" aria-label="高频工作">
        {studentRecordVersion>=17&&students&&<button type="button" className="secondary" aria-current={page==="sop"?"page":undefined}
          disabled={locked||editorBusy||intakeOpen} onClick={()=>navigate("sop")}>督学工作流 SOP</button>}
        {scheduleEnabled&&studentRecordVersion>=17&&<button type="button" className="secondary" aria-current={page==="group-attendance"?"page":undefined}
          disabled={!students||locked||editorBusy||intakeOpen} onClick={()=>{setGroupStudent(undefined);navigate("group-attendance");}}>今日到课</button>}
        {studentRecordVersion>=19&&students&&<button type="button" className="secondary" aria-current={page==="daily-report"?"page":undefined}
          disabled={locked||editorBusy||intakeOpen} onClick={()=>navigate("daily-report")}>每日日报</button>}
        {studentRecordVersion>=16&&students&&<button type="button" className="secondary" aria-current={page==="teaching-office"?"page":undefined}
          disabled={locked||editorBusy||intakeOpen} onClick={()=>navigate("teaching-office")}>教学办公</button>}
        {scheduleEnabled&&<button className="secondary" type="button" aria-current={showingWorkspace ? "page" : undefined}
          disabled={!students||locked||editorBusy||intakeOpen} onClick={()=>navigate("students")}>学生档案</button>}
        </nav>
        <nav className="workspace-secondary" aria-label="其他业务">
        {studentRecordVersion>=16&&students&&<button type="button" className="secondary" aria-current={page==="learning-board"&&!learning?"page":undefined}
          disabled={locked||editorBusy||intakeOpen} onClick={()=>navigate("learning-board")}>学习管理总览</button>}
        {studentRecordVersion>=13&&students&&<button type="button" className="secondary" aria-current={page==="plan-board"&&!learning?"page":undefined}
          disabled={locked||editorBusy||intakeOpen} onClick={()=>navigate("plan-board")}>学习规划总览</button>}
        {studentRecordVersion >= 11 && students && <button type="button" className="secondary" disabled={locked || editorBusy || intakeOpen}
          onClick={()=>setPlanImportOpen(true)}>导入 Word 规划</button>}
        {scheduleEnabled && <>
          <button className="secondary" type="button" ref={scheduleNav} aria-current={page === "schedule" && !learning ? "page" : undefined}
            disabled={!students || locked || editorBusy || intakeOpen} onClick={() => navigate("schedule")}>{studentRecordVersion>=17?"精确排课":"全局总课表"}</button>
          {studentRecordVersion<17&&<button className="secondary" type="button" aria-current={page === "board" && !learning ? "page" : undefined}
            disabled={!students || locked || editorBusy || intakeOpen} onClick={() => navigate("board")}>今日到校看板</button>}
        </>}
        <button className="secondary" type="button" aria-expanded={protectionOpen} aria-controls="data-export-center"
          disabled={protectionBusy || exportBusy} onClick={() => setProtectionOpen(open => !open)}>数据导出与备份</button>
        </nav>
      </div>
    </header>
    {studentRecordVersion>=16&&students&&<div hidden={page!=="teaching-office"}><TeachingOfficePanel api={api} students={students}
      requestedSection={officeSection}/></div>}
    {studentRecordVersion>=17&&students&&<div className="schedule-page" hidden={page!=="sop"||Boolean(learning)}>
      <SopPanel api={api} visible={page==="sop"&&!learning} onNavigate={followSopLink} personalEnabled={studentRecordVersion>=20}/>
    </div>}
    {studentRecordVersion>=19&&students&&<div hidden={page!=="daily-report"||Boolean(learning)}>
      <DailyReportPanel api={api} students={students} visible={page==="daily-report"&&!learning} personalEnabled={studentRecordVersion>=20}/>
    </div>}
    {planImportOpen&&students&&<StudyPlanImportPanel api={api} students={students} onClose={()=>setPlanImportOpen(false)}
      onSaved={()=>setPlanRefresh(value=>value+1)} />}
    {workspaceInfo?.capacity&&workspaceInfo.capacity.stores.some(store=>store.bytes>=workspaceInfo.capacity!.warning)&&
      <p className="notice pending" role="status">数据库接近 32 MiB 完整备份上限。请现在生成并校验完整备份。达到上限的新增写入会显示失败，保留档案及已确认记录。</p>}
    {quick&&quickStudent&&<QuickLearningPanel key={quickStudent.id} api={api} student={quickStudent} attendanceId={quick.attendanceId} initialDate={quick.date}
      onClose={()=>setQuick(undefined)} onSaved={()=>{setHistoryRefresh(n=>n+1);setPlanRefresh(n=>n+1);}}/>}
    <section id="data-export-center" hidden={!protectionOpen} aria-label="数据导出与备份">
      <div className="schedule-heading-actions"><h1>数据导出与备份</h1><button className="secondary" type="button"
        disabled={protectionBusy || exportBusy} onClick={() => setProtectionOpen(false)}>收起数据面板</button></div>
      <p className="muted">仅备份和导出已保存记录。未保存草稿仍保留在原页面，请先保存需要纳入的内容。</p>
      <DataProtectionPanel capacity={workspaceInfo?.capacity} api={api} backupFormat={workspaceInfo?.backupFormat} onBusyChange={setProtectionBusy} />
      <BusinessExportPanel api={api} supported={workspaceInfo?.backupFormat === 2 && studentRecordVersion >= 6} onBusyChange={setExportBusy} />
    </section>
    {parentFollowUpEnabled && students && <StudentWriteRecoveryPanel api={api} students={students}
      refresh={studentWriteRefresh} onResolved={resolution => {
        setWriteResolution(resolution); setListRefresh(value => value + 1);
      }} />}
    {!showingWorkspace && (!students || scheduleEnabled === undefined) &&
      <p className="schedule-page" role="status">{listError || "正在读取课表…"}</p>}
    {!showingWorkspace && !students && listError && <button type="button" className="secondary" onClick={() => setListRefresh(value => value + 1)}>重新读取档案</button>}
    {scheduleEnabled && students && <div hidden={page !== "schedule" && !learning}>
      <WeeklySchedulePanel api={api} recurringEnabled={studentRecordVersion >= 9} flexEnabled={studentRecordVersion >= 10} students={students} studentId={studentFilter} setStudentId={setStudentFilter}
        learning={learning} onQuickLearning={studentRecordVersion>=14?openQuick:undefined} learningBackLabel={page === "learning-board" ? "返回学习管理" : page === "plan-board" ? "返回规划总览" : page === "board" ? "返回今日到校" : page === "students" ? "返回学生概览" : undefined} onLearning={openLearning} onExitLearning={closeLearning}
        learningLeaveGuard={learningLeaveGuard} onStudent={(id, trigger) => openLinkedStudent(id, "schedule", trigger)}
        summary={<section className="schedule-attendance" aria-labelledby="schedule-attendance-title">
          <h2 id="schedule-attendance-title">今日到校{attendance.result?.ok && <> · <time dateTime={attendance.result.value.date}>{attendance.result.value.date}</time></>}</h2>
          {!attendance.result ? <p role="status" className="muted">正在读取今日到校…</p>
            : attendance.result.ok ? <AttendanceOverview day={attendance.result.value} compact />
            : <p role="alert">{attendance.result.message}</p>}
        </section>} />
    </div>}
    {studentRecordVersion>=16&&<div hidden={page!=="learning-board"||Boolean(learning)}><WeeklyLearningManagement api={api} refresh={planRefresh}
      visible={page==="learning-board"&&!learning} onJump={jumpFromLearning} onDraft={queueActivity}/></div>}
    {studentRecordVersion>=13&&<div hidden={page!=="plan-board"||Boolean(learning)}><StudyPlanBoard api={api} refresh={planRefresh} visible={page==="plan-board"&&!learning}
      onLearning={openLearning} onPlan={(studentId,id,revision,trigger)=>{
        if(planEdit.dirty&&!canLeaveStudentDrafts())return;
        if(openLinkedStudent(studentId,"plan-board",trigger)){
          setPlanJump(old=>({studentId,id,revision,sequence:(old?.sequence??0)+1}));
        }
      }}/></div>}
    {scheduleEnabled && students && <div hidden={page !== "board" || Boolean(learning)}>
      <AttendanceBoard api={api} result={attendance.result} reload={attendance.reload} students={students}
        onStudent={(id, trigger) => openLinkedStudent(id, "board", trigger)} onLearning={openLearning} onQuick={studentRecordVersion>=14?openQuick:undefined}/>
    </div>}
    {studentRecordVersion>=17&&students&&<div hidden={page!=="group-attendance"||Boolean(learning)}>
      <GroupAttendancePanel api={api} students={students} visible={page==="group-attendance"&&!learning} studentFilter={groupStudent} feeEnabled={studentRecordVersion>=21}
        onPrecision={()=>navigate("board")} onSaved={()=>{attendance.reload();setPlanRefresh(n=>n+1);}}
        onStudent={(id,trigger)=>{openLinkedStudent(id,"group-attendance",trigger);}}/>
    </div>}
    <div className="workspace" hidden={!showingWorkspace || Boolean(learning)}>
      <aside className="roster" aria-label="学生档案">
        <div className="roster-heading"><h2>学生档案</h2>
          <button className="secondary" disabled={locked || editorBusy || intakeOpen || !students} onClick={() => {
            if (!canLeaveStudentDrafts()) return;
            setCreating(true); setNotice(undefined);
          }}>新建学生</button>
        </div>
        <button className="secondary intake-entry" type="button" disabled={locked || editorBusy || intakeOpen || !students}
          onClick={() => {
            if (!canLeaveStudentDrafts()) return;
            setIntakeOpen(true); setNotice(undefined);
          }}>导入学生 JSON</button>
        {!listError && !students && <p role="status" className="muted">正在读取档案…</p>}
        {listError && <div className="notice failure" role="alert">{listError} <button className="secondary" onClick={() => setListRefresh(value => value + 1)}>重新读取</button></div>}
        {students?.length === 0 && <p className="muted">还没有学生档案。</p>}
        {studentRecordVersion >= 8 && <label className="student-roster-filter">名单状态
          <select value={rosterStatus} disabled={locked || editorBusy || intakeOpen} onChange={event => {
            const status = event.target.value as LifecycleStatus | "all";
            const filtered = students?.filter(student => status === "all" || (student.lifecycleStatus ?? "active") === status);
            if (!creating && filtered?.some(student => student.id === activeId)) { setRosterStatus(status); return; }
            if (!canLeaveStudentDrafts()) return;
            setRosterStatus(status); setActiveId(groupByGrade(filtered??[])[0]?.students[0].id); setCreating(false); setNotice(undefined);
          }}>
            {(Object.keys(lifecycleLabels) as LifecycleStatus[]).map(status => <option key={status} value={status}>{lifecycleLabels[status]}</option>)}
            <option value="all">全部状态</option>
          </select>
        </label>}
        {students?.length !== 0 && rosterStudents?.length === 0 && <p className="muted">当前状态下没有学生档案。</p>}
        <div className="roster-grade-groups">{rosterGroups.map(group=><section key={group.key} className="roster-grade">
          <h3><button type="button" className="secondary roster-grade-heading" aria-expanded={!collapsedGrades.has(group.key)}
            aria-controls={"roster-grade-"+group.key} onClick={()=>setCollapsedGrades(previous=>{
              const next=new Set(previous);
              if(next.has(group.key))next.delete(group.key);else next.add(group.key);
              return next;
            })}>{group.label}<span>{group.students.length} 人</span></button></h3>
          <ul id={"roster-grade-"+group.key} className="student-list" hidden={collapsedGrades.has(group.key)}>{group.students.map(student => <li key={student.id}>
          <button disabled={locked || editorBusy || intakeOpen} aria-pressed={!creating && student.id === activeId} onClick={() => {
            if (student.id === activeId && !creating) return;
            if (!canLeaveStudentDrafts()) return;
            setActiveId(student.id); setCreating(false); setNotice(undefined);
          }}><strong>{student.alias}</strong><span>{student.grade} · {student.subjects}{rosterStatus === "all" && student.lifecycleStatus && ` · ${lifecycleLabels[student.lifecycleStatus]}`}</span></button>
        </li>)}</ul></section>)}</div>
      </aside>
      <div className="detail">
        {notice && <div className={"notice " + notice.type} role={notice.type === "failure" ? "alert" : "status"}>
          <span>{notice.message}</span>
          {pending && <div className="retry-actions">
            <button className="secondary" disabled={busy} onClick={() => void checkPending()}>核对本地记录</button>
            <button className="secondary" disabled={busy} onClick={() => void save(pending)}>重试同一请求</button>
          </div>}
        </div>}
        {intakeOpen && students && <StudentIntakePanel api={api} students={students} student={active} backupFormat={workspaceInfo?.backupFormat}
          onImported={studentId => {
            setActiveId(studentId); setCreating(false); setListRefresh(value => value + 1);
          }} onBusyChange={setIntakeBusy} onClose={() => {
            if (intakeBusy) return;
            setIntakeOpen(false); setListRefresh(value => value + 1);
          }} />}
        <div className="student-content" hidden={intakeOpen}>
          {showStudentForm ? <StudentForm key={formVersion} disabled={locked} submit={input => void save({ kind: "student", input })} />
            : active && <StudentDetail student={active} api={api} intakeOpen={intakeOpen}
              overviewVisible={showingWorkspace && !learning}
              focusPlan={planJump?.studentId===active.id?planJump.sequence:undefined}
              focusLearning={weekJump?.studentId===active.id&&weekJump.section!=="work"?{section:weekJump.section,recordId:weekJump.recordId,sequence:weekJump.sequence}:undefined}
              weeklyReview={studentRecordVersion>=16&&<WeeklyReviewPanel key={active.id} api={api} studentId={active.id} refresh={planRefresh}
                onActivity={reviewActivity}/>}
              learningTracking={studentRecordVersion>=15&&<LearningTrackingPanel key={active.id} api={api} studentId={active.id}
                onActivity={unitActivity} onSaved={()=>setPlanRefresh(n=>n+1)}/>}
              studyPlan={studentRecordVersion>=12&&<StudyPlanStudentPanel key={active.id+":"+(planJump?.studentId===active.id?planJump.sequence:0)} api={api} student={active}
                refresh={planRefresh} onActivity={planActivity} revisionsEnabled={studentRecordVersion>=13}
                focusPlan={planJump?.studentId===active.id?planJump:undefined}/>}
              overview={studentRecordVersion >= 8 ? openSource => <StudentOverview key={active.id} studentId={active.id}
                api={api} openSource={openSource} openVisit={openLearning} /> : undefined}
              actions={scheduleEnabled && <div className="schedule-heading-actions">
                {studentRecordVersion>=14&&<button type="button" className="secondary" disabled={Boolean(quick)||editorBusy} onClick={()=>openQuick(active.id)}>快速学习登记</button>}
                {profileReturn && <button className="secondary" type="button" disabled={editorBusy} onClick={returnToOrigin}>
                  {profileReturn === "learning-board" ? "返回学习管理" : profileReturn === "plan-board" ? "返回规划总览" : profileReturn === "board" || profileReturn==="group-attendance" ? "返回今日到课" : "返回课表"}
                </button>}
                {studentRecordVersion>=17&&<button className="secondary" type="button" disabled={locked||editorBusy}
                  onClick={()=>{setGroupStudent(active.id);navigate("group-attendance");}}>查看到课与时长</button>}
                <button className="secondary" type="button" disabled={locked || editorBusy}
                  onClick={() => {
                    entry.current = null;
                    setProfileReturn(undefined);
                    setStudentFilter(active.id);
                    setPage("schedule");
                    window.scrollTo(0, 0);
                  }}>查看该学生排课</button>
              </div>}
              fees={studentRecordVersion>=21&&<StudentFeePanel key={active.id} api={api} studentId={active.id} refresh={planRefresh} onActivity={setFeeActivity}/>}
              lifecycle={studentRecordVersion >= 8 && <StudentLifecyclePanel key={active.id} studentId={active.id} api={api}
                handoverEnabled={studentRecordVersion>=21} alias={active.alias}
                onDeleted={()=>{setActiveId(undefined);setStudents(rows=>rows?.filter(row=>row.id!==active.id));setListRefresh(n=>n+1);}}
                onSaved={updateLifecycle} onActivity={lifecycleActivity} refreshRecovery={refreshStudentWrites} resolution={writeResolution} />}
              edit={studentEditEnabled && <StudentEditPanel key={active.id} studentId={active.id} api={api}
                onDirtyChange={setStudentEditDirty} onBusyChange={setStudentEditBusy}
                onSaved={() => setListRefresh(value => value + 1)} />}
              recordPanels={(Object.keys(studentRecordDefinitions) as StudentRecordKind[])
                .filter(kind => kind !== "training" && studentRecordDefinitions[kind].version <= studentRecordVersion).map(kind => ({
                  id: kind, label: studentRecordDefinitions[kind].label,
                  content: <StudentRecordsPanel key={active.id + kind} studentId={active.id} kind={kind} recordVersion={studentRecordVersion} api={api}
                    onActivity={onRecordActivity} onRecoveryChange={refreshStudentWrites} recoveryResolution={writeResolution} overview={kind === "score" ? records => <ScoreTrend records={records} studentId={active.id} ranksEnabled={studentRecordVersion >= 7} /> : undefined}
                    after={kind === "improvement" ? plans => plans.length > 0 &&
                      <TrainingForPlan api={api} studentId={active.id} plans={plans} onActivity={onRecordActivity}
                        onRecoveryChange={refreshStudentWrites} recoveryResolution={writeResolution} /> : undefined} />,
                }))}
              parentFollowUp={parentFollowUpEnabled && <ParentFollowUpPanel key={active.id} studentId={active.id} api={api}
                onDirtyChange={setParentFollowUpDirty} onBusyChange={setParentFollowUpBusy}
                onRecoveryChange={refreshStudentWrites} recoveryResolution={writeResolution} />}
              growth={<GrowthProfilePanel key={active.id} student={active} api={api}
                onDirtyChange={setGrowthDirty} onBusyChange={setGrowthBusy} />}
              history={<div className="learning">
                <LessonForm key={active.id + formVersion} student={active} disabled={locked || !visibleHistory?.rows}
                  submit={input => void save({ kind: "lesson", input })} />
                <HistoryView history={visibleHistory} reload={() => setHistoryRefresh(value => value + 1)} />
              </div>} />}
          {students && <WorkLogPanel students={students} api={api} backupFormat={workspaceInfo?.backupFormat}
            focusItem={weekJump?.section==="work"&&weekJump.studentId===activeId&&weekJump.recordId?{id:weekJump.recordId,sequence:weekJump.sequence}:undefined}/> }
        </div>
      </div>
    </div>
  </main>;
}

createRoot(document.getElementById("root")!).render(<App />);
