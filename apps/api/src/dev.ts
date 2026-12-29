// `pnpm dev` only: runs the API and the worker next to each other from one watched build. Two
// `nest start --watch` would delete each other's dist/. In production they are separate processes.
import { fork } from "node:child_process";
import { join } from "node:path";

const children = ["main.js", "worker.js"].map((entry) => {
  const child = fork(join(__dirname, entry), { execArgv: process.execArgv });
  // One of them failing leaves the other running; saving a file restarts both.
  child.on("exit", (code) => {
    if (code) console.error(`${entry} exited with code ${code}`);
  });
  return child;
});

// Ctrl+C reaches the children by itself; a signal sent to this process only must be passed on. The
// handlers also keep this process alive until both children have shut down.
process.on("SIGINT", () => undefined);
process.on("SIGTERM", () => {
  for (const child of children) child.kill("SIGTERM");
});
