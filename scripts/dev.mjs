import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "..");
const devServerUrl = "http://127.0.0.1:5173";
const mainOutputPath = path.join(projectRoot, "dist-electron", "main", "main.js");
const preloadOutputPath = path.join(projectRoot, "dist-electron", "main", "preload.js");
const distElectronPath = path.join(projectRoot, "dist-electron");

const cliScripts = {
  electron: path.join(projectRoot, "node_modules", "electron", "cli.js"),
  tsc: path.join(projectRoot, "node_modules", "typescript", "bin", "tsc"),
  vite: path.join(projectRoot, "node_modules", "vite", "bin", "vite.js")
};

const longRunningProcesses = [];
let electronProcess = null;
let distWatcher = null;
let restartTimer = null;
let shouldRestartElectron = false;
let shuttingDown = false;

function resolveCliScript(name) {
  return cliScripts[name];
}

function getElectronEnv(extraEnv = {}) {
  const env = {
    ...process.env,
    ...extraEnv
  };
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function assertCliScriptsExist() {
  const missingScripts = Object.entries(cliScripts)
    .filter(([, cliPath]) => !fs.existsSync(cliPath))
    .map(([name, cliPath]) => `${name}: ${cliPath}`);

  if (missingScripts.length === 0) {
    return;
  }

  throw new Error(
    `Missing local dependencies. Run "npm install" first.\n${missingScripts.join("\n")}`
  );
}

async function waitForFile(targetPath, timeoutMs = 120000) {
  const startedAt = Date.now();
  while (!fs.existsSync(targetPath)) {
    if (Date.now() - startedAt > timeoutMs) {
      throw new Error(`Timed out waiting for file: ${targetPath}`);
    }

    await wait(250);
  }
}

async function waitForServer(url, timeoutMs = 120000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt <= timeoutMs) {
    const isReady = await new Promise((resolve) => {
      const request = http.get(url, (response) => {
        response.resume();
        resolve(Boolean(response.statusCode && response.statusCode < 500));
      });

      request.on("error", () => resolve(false));
      request.setTimeout(1000, () => {
        request.destroy();
        resolve(false);
      });
    });

    if (isReady) {
      return;
    }

    await wait(250);
  }

  throw new Error(`Timed out waiting for dev server: ${url}`);
}

function stopChild(child) {
  if (!child || child.killed) {
    return;
  }

  if (process.platform === "win32") {
    spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore" });
    return;
  }

  child.kill("SIGTERM");
}

function shutdown(exitCode = 0) {
  if (shuttingDown) {
    return;
  }

  shuttingDown = true;

  if (restartTimer) {
    clearTimeout(restartTimer);
    restartTimer = null;
  }

  distWatcher?.close();
  distWatcher = null;

  if (electronProcess) {
    stopChild(electronProcess);
    electronProcess = null;
  }

  for (const child of longRunningProcesses) {
    stopChild(child);
  }

  setTimeout(() => process.exit(exitCode), 250);
}

function spawnLongRunningProcess(command, args, extraEnv = {}) {
  const child = spawn(process.execPath, [command, ...args], {
    cwd: projectRoot,
    stdio: "inherit",
    env: { ...process.env, ...extraEnv }
  });

  longRunningProcesses.push(child);
  child.on("error", (error) => {
    if (shuttingDown) {
      return;
    }

    console.error(error);
    shutdown(1);
  });
  child.on("exit", (code) => {
    if (shuttingDown) {
      return;
    }

    shutdown(code ?? 1);
  });

  return child;
}

function launchElectron() {
  electronProcess = spawn(process.execPath, [resolveCliScript("electron"), "."], {
    cwd: projectRoot,
    stdio: "inherit",
    env: getElectronEnv({ VITE_DEV_SERVER_URL: devServerUrl })
  });

  electronProcess.on("error", (error) => {
    if (shuttingDown) {
      return;
    }

    console.error(error);
    shutdown(1);
  });
  electronProcess.on("exit", (code) => {
    const restarting = shouldRestartElectron;
    electronProcess = null;

    if (shuttingDown) {
      return;
    }

    if (restarting) {
      shouldRestartElectron = false;
      launchElectron();
      return;
    }

    shutdown(code ?? 0);
  });
}

function scheduleElectronRestart() {
  if (!electronProcess || shuttingDown) {
    return;
  }

  if (restartTimer) {
    clearTimeout(restartTimer);
  }

  restartTimer = setTimeout(() => {
    if (!electronProcess || shuttingDown) {
      return;
    }

    shouldRestartElectron = true;
    stopChild(electronProcess);
  }, 150);
}

function watchElectronBuildOutput() {
  distWatcher = fs.watch(distElectronPath, { recursive: true }, (_eventType, filename) => {
    if (!filename) {
      return;
    }

    const normalizedName = filename.replace(/\\/g, "/");
    if (!normalizedName.endsWith(".js")) {
      return;
    }

    scheduleElectronRestart();
  });
}

async function main() {
  assertCliScriptsExist();

  spawnLongRunningProcess(resolveCliScript("vite"), ["--host", "127.0.0.1", "--strictPort"]);
  spawnLongRunningProcess(resolveCliScript("tsc"), [
    "-p",
    "tsconfig.main.json",
    "--watch",
    "--preserveWatchOutput"
  ]);

  await Promise.all([
    waitForServer(devServerUrl),
    waitForFile(mainOutputPath),
    waitForFile(preloadOutputPath)
  ]);

  watchElectronBuildOutput();
  launchElectron();
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

main().catch((error) => {
  console.error(error);
  shutdown(1);
});
