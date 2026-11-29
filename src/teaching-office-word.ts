import { WorkspaceFault } from "./workspace-fault";

export function rejectUnmappedOfficeWord(): never {
  throw new WorkspaceFault("invalid","尚未登记可定点填写的机构 Word 原模板。请从学习规划中打开原始 Word 文件。");
}
