import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/**
 * Ứng viên Python chạy được CLI trong repo.
 *
 * Ưu tiên `EXAM_SCHEDULER_PYTHON` trong `.env`, rồi các bản cài mặc định trên Windows,
 * cuối cùng là lệnh có trong PATH. Bản đầu tiên chạy được sẽ được dùng.
 */
export function pythonCandidates(): Array<{ cmd: string; args: string[] }> {
  const out: Array<{ cmd: string; args: string[] }> = [];
  const push = (cmd: string, args: string[] = []) => {
    if (cmd && !out.some((c) => c.cmd === cmd && c.args.join(" ") === args.join(" "))) {
      out.push({ cmd, args });
    }
  };

  if (process.env.EXAM_SCHEDULER_PYTHON) push(process.env.EXAM_SCHEDULER_PYTHON);

  const localAppData = process.env.LOCALAPPDATA;
  if (localAppData) {
    try {
      for (const dir of fs.readdirSync(path.join(localAppData, "Programs", "Python"))) {
        if (!/^Python3\d+$/.test(dir)) continue;
        push(path.join(localAppData, "Programs", "Python", dir, "python.exe"));
      }
    } catch {
      /* không có thư mục này thì bỏ qua */
    }
  }

  push("py", ["-3"]);
  push("python3");
  push("python");
  return out;
}

/** Chạy một CLI Python, gửi payload qua stdin và gom stdout/stderr. */
export function runPythonCli(
  candidate: { cmd: string; args: string[] },
  scriptPath: string,
  payload: string,
  cwd: string,
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(candidate.cmd, [...candidate.args, scriptPath], {
      cwd,
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d.toString()));
    child.stderr.on("data", (d) => (stderr += d.toString()));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code: code ?? -1, stdout, stderr }));
    child.stdin.write(payload);
    child.stdin.end();
  });
}
