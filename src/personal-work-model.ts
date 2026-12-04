import {shanghaiMinute,weekday} from "./schedule-calendar";

export const personalShiftLabels={rest:"休息",early:"早班",late:"晚班",weekend:"周末班"} as const;
export type PersonalShift=keyof typeof personalShiftLabels;
export const personalHours={
  rest:[],early:["09:00","12:00","14:00","19:00"],late:["09:00","12:00","16:00","21:00"],
  weekend:["08:00","12:00","14:00","18:00"],
} as const;
export const personalReportHours={
  rest:[],early:["09:00—12:00","14:00—16:00","16:00—19:00"],late:["09:00—12:00","16:00—18:00","18:00—21:00"],
  weekend:["08:00—10:00","10:00—12:00","14:00—16:00","16:00—18:00"],
} as const;
export const personalWeekdays=["周一","周二","周三","周四","周五","周六","周日"] as const;
export const defaultPersonalWeek:readonly PersonalShift[]=["rest","late","early","late","early","weekend","weekend"];
export const punchLabels={amIn:"上午上班打卡",amOut:"上午下班打卡",pmIn:"下午上班打卡",pmOut:"下午下班打卡"} as const;
export const punchKeys=Object.keys(punchLabels) as PunchKey[];
export type PunchKey=keyof typeof punchLabels;
export type PunchMode="now"|"backfill"|"revoke";
export interface PersonalWeek {revision:number;effectiveOn:string;shifts:PersonalShift[];weekendPunches:boolean}
export interface PersonalOverride {revision:number;shift:PersonalShift|null}
export interface PersonalPunch {
  date:string;key:PunchKey;revision:number;mode:PunchMode;plannedAt:number;actualAt:number|null;registeredAt:number;
}
export interface PersonalPunchSlot {
  key:PunchKey;plannedAt:number;history:PersonalPunch[];active:boolean;
}
export interface PersonalDay {
  date:string;shift:PersonalShift;weekendPunches:boolean;weekly:PersonalWeek;override:PersonalOverride;slots:PersonalPunchSlot[];
}
export type PersonalChange=
  | {kind:"week";requestId:string;expectedRevision:number;shifts:PersonalShift[];weekendPunches:boolean}
  | {kind:"override";requestId:string;expectedRevision:number;date:string;shift:PersonalShift|null}
  | {kind:"punch";requestId:string;expectedRevision:number;date:string;key:PunchKey;mode:PunchMode;plannedAt:number;actualTime?:string};
export type PersonalWorkRequest=PersonalChange|{kind:"punchBatch";punches:Extract<PersonalChange,{kind:"punch"}>[]};
export const isPersonalShift=(value:unknown):value is PersonalShift=>typeof value==="string"&&Object.hasOwn(personalShiftLabels,value);
export const isPersonalDate=(value:unknown):value is string=>shanghaiMinute(value,"00:00")!==null;
export function plannedPunchTime(date:string,shift:PersonalShift,weekendPunches:boolean,key:PunchKey):number|null{
  const dow=weekday(date);
  if(shift==="rest"||((dow===0||dow===6||shift==="weekend")&&!weekendPunches))return null;
  return shanghaiMinute(date,personalHours[shift][punchKeys.indexOf(key)]);
}
