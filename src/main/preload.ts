import { contextBridge, ipcRenderer } from "electron";
import type { BridgeApi, CustomCommandInput } from "../shared/types";

const bridge: BridgeApi = {
  getSnapshot: () => ipcRenderer.invoke("snapshot:get"),
  importChm: (explicitPath?: string) => ipcRenderer.invoke("chm:import", explicitPath),
  toggleFavorite: (commandId: number) => ipcRenderer.invoke("favorite:toggle", commandId),
  updateFavoriteNote: (commandId: number, note: string) =>
    ipcRenderer.invoke("favorite:update-note", commandId, note),
  saveCustomCommand: (payload: CustomCommandInput) => ipcRenderer.invoke("custom:save", payload),
  deleteCustomCommand: (commandId: number) => ipcRenderer.invoke("custom:delete", commandId),
  exportCustomCommands: () => ipcRenderer.invoke("custom:export"),
  importCustomCommands: () => ipcRenderer.invoke("custom:import")
};

contextBridge.exposeInMainWorld("m2guide", bridge);

