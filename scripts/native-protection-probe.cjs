const { spawn } = require("node:child_process");
const childProcess = require("node:child_process");
const { basename, parse, resolve } = require("node:path");
const { realpathSync, statSync } = require("node:fs");
const { freemem } = require("node:os");
const tmp = process.env.SW_NATIVE_DIAG_ROOT;
if (process.platform !== "win32" || !tmp || (!process.env.GITHUB_ACTIONS && process.env.SW_NATIVE_DIAG_LOCAL !== "1")) {
  throw new Error("Use an explicitly isolated synthetic Windows test root.");
}

function describeTarget(path) {
  if (!path) return null;
  const target = resolve(path);
  if (!target.toLowerCase().startsWith(resolve(tmp).toLowerCase() + "\\")) return { withinSyntheticRoot: false };
  try {
    const canonical = realpathSync.native(target);
    const id = statSync(target, { bigint: true });
    return { withinSyntheticRoot: true, volume: parse(canonical).root, canonicalPathMatches: canonical.toLowerCase() === target.toLowerCase(),
      dev: String(id.dev), fileId: String(id.ino), links: String(id.nlink), directory: id.isDirectory() };
  } catch (error) {
    return { withinSyntheticRoot: true, code: safeCode(error?.code) };
  }
}

let reported = 0;
const safeCode = code => typeof code === "string" && /^[A-Z][A-Z0-9_]{0,39}$/.test(code) ? code : null;
function approvedError(line) {
  const text = line.trim();
  if (/^[A-Za-z][A-Za-z .-]{1,220}[.!]?$/.test(text)) return text;
  if (/^Relative open\/create failed \(NTSTATUS [0-9A-F]{8}\)\.$/i.test(text)) return text;
  return text ? "[non-allowlisted native stderr omitted]" : "";
}

childProcess.spawn = function (file, args, options) {
  if (basename(file).toLowerCase() !== "recovery-io.exe" || !Array.isArray(args)) return spawn.apply(this, arguments);
  const command = args[0];
  const target = describeTarget(args[1]);
  if (!target?.withinSyntheticRoot) return spawn.apply(this, arguments);
  const defaultLimit = 161 * 1024 * 1024;
  const available = Math.min(freemem(), process.availableMemory());
  const maxAffordableBytes = Math.max(0, Math.floor((available - 128 * 1024 * 1024) / 8));
  const expectedCeiling = command === "publish-business" ? 1024 : defaultLimit;
  const child = spawn.call(this, file, args, options);
  let outputBytes = 0;
  let stderrBytes = 0;
  let stderr = "";
  let stdinError = null;
  let spawnError = null;
  child.stderr.on("data", chunk => {
    stderrBytes += chunk.length;
    if (stderr.length < 768) stderr += chunk.toString("utf8").slice(0, 768 - stderr.length);
  });
  child.stdout.on("data", chunk => { outputBytes += chunk.length; });
  child.stdin.on("error", error => { stdinError = safeCode(error.code) ?? "UNKNOWN"; });
  child.on("error", error => { spawnError = safeCode(error.code) ?? "UNKNOWN"; });
  child.on("close", (exitCode, signal) => {
    if (process.env.SW_NATIVE_DIAG_FULL === "1" && (exitCode === 0 || ++reported > 16)) return;
    const nativeError = stderr.split(/\r?\n/).map(approvedError).filter(Boolean).slice(0, 5);
    console.error("NATIVE_PROBE " + JSON.stringify({
      command, exitCode, signal, stdinError, spawnError, outputBytes, expectedCeiling,
      outputOverflow: outputBytes > expectedCeiling, availableMemoryAtSpawn: available, memoryEstimate: maxAffordableBytes, outputOverMemoryEstimate: outputBytes > maxAffordableBytes,
      stderrBytes, stderrTruncated: stderrBytes > 768, nativeError, target
    }));
  });
  return child;
};
