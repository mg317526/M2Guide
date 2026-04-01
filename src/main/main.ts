import path from "node:path";
import fs from "node:fs";
import { app, BrowserWindow, dialog, ipcMain } from "electron";
import { DatabaseService } from "./db";
import { parseChmFile } from "./chm-parser";
import type { CustomCommandInput, OperationResult } from "../shared/types";

let mainWindow: BrowserWindow | null = null;
let database: DatabaseService;

function getDatabasePath() {
  return path.join(app.getPath("userData"), "data", "m2guide.db");
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1560,
    height: 980,
    minWidth: 1280,
    minHeight: 820,
    title: "M2 引擎指南助手",
    backgroundColor: "#0b1020",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    mainWindow.loadURL(devServerUrl);
    return;
  }

  const indexPath = path.join(app.getAppPath(), "dist", "renderer", "index.html");
  mainWindow.loadFile(indexPath);
}

async function selectChmFile() {
  const result = await dialog.showOpenDialog({
    title: "选择 M2 帮助文档",
    properties: ["openFile"],
    filters: [
      { name: "HTML Help", extensions: ["chm", "chw"] },
      { name: "All Files", extensions: ["*"] }
    ]
  });

  if (result.canceled || !result.filePaths[0]) {
    return "";
  }

  return result.filePaths[0];
}

async function importChm(explicitPath?: string): Promise<OperationResult<Awaited<ReturnType<DatabaseService["getSnapshot"]>>>> {
  const selectedPath = explicitPath || (await selectChmFile());
  if (!selectedPath) {
    return { ok: true, data: database.getSnapshot() };
  }

  try {
    const dataset = parseChmFile(selectedPath);
    database.importDataset(selectedPath, dataset);
    return { ok: true, data: database.getSnapshot() };
  } catch (error) {
    const message = error instanceof Error ? error.message : "导入失败";
    database.logImportFailure(selectedPath, message);
    return { ok: false, error: message, data: database.getSnapshot() };
  }
}

async function exportCustomCommands() {
  const result = await dialog.showSaveDialog({
    title: "导出自定义指令",
    defaultPath: path.join(app.getPath("documents"), "m2guide-custom-commands.json"),
    filters: [{ name: "JSON", extensions: ["json"] }]
  });

  if (result.canceled || !result.filePath) {
    return { ok: false, message: "已取消导出" };
  }

  database.exportCustomCommands(result.filePath);
  return { ok: true, path: result.filePath };
}

async function importCustomCommands() {
  const result = await dialog.showOpenDialog({
    title: "导入自定义指令",
    properties: ["openFile"],
    filters: [{ name: "JSON", extensions: ["json"] }]
  });

  if (result.canceled || !result.filePaths[0]) {
    return database.getSnapshot();
  }

  database.importCustomCommands(result.filePaths[0]);
  return database.getSnapshot();
}

function registerIpc() {
  ipcMain.handle("snapshot:get", async () => database.getSnapshot());
  ipcMain.handle("chm:import", async (_event, explicitPath?: string) => importChm(explicitPath));
  ipcMain.handle("favorite:toggle", async (_event, commandId: number) => {
    database.toggleFavorite(commandId);
    return database.getSnapshot();
  });
  ipcMain.handle("favorite:update-note", async (_event, commandId: number, note: string) => {
    database.updateFavoriteNote(commandId, note);
    return database.getSnapshot();
  });
  ipcMain.handle("custom:save", async (_event, payload: CustomCommandInput) => {
    database.saveCustomCommand(payload);
    return database.getSnapshot();
  });
  ipcMain.handle("custom:delete", async (_event, commandId: number) => {
    database.deleteCustomCommand(commandId);
    return database.getSnapshot();
  });
  ipcMain.handle("custom:export", async () => exportCustomCommands());
  ipcMain.handle("custom:import", async () => importCustomCommands());
}

app.whenReady().then(() => {
  const databasePath = getDatabasePath();
  fs.mkdirSync(path.dirname(databasePath), { recursive: true });
  database = new DatabaseService(databasePath);
  registerIpc();
  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

