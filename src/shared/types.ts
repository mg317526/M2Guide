export interface CategoryRecord {
  id: number;
  parentId: number | null;
  name: string;
  path: string;
  isCustom: boolean;
  sortOrder: number;
}

export interface ParameterItem {
  name: string;
  type: string;
  description: string;
}

export interface CommandRecord {
  id: number;
  categoryId: number;
  categoryName: string;
  categoryPath: string;
  name: string;
  type: string;
  syntax: string;
  description: string;
  parameters: ParameterItem[];
  returnValue: string;
  exampleCode: string;
  notes: string;
  contentHtml: string;
  contentText: string;
  sourceFile: string;
  sourceLocal: string;
  isCustom: boolean;
  exampleAvailable: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface FavoriteRecord {
  id: number;
  commandId: number;
  note: string;
  sortOrder: number;
  createdAt: string;
}

export interface ParseLogRecord {
  id: number;
  fileName: string;
  status: "success" | "failed";
  totalCategories: number;
  totalCommands: number;
  errorMessage: string;
  createdAt: string;
}

export interface AppSnapshot {
  categories: CategoryRecord[];
  commands: CommandRecord[];
  favorites: FavoriteRecord[];
  parseLogs: ParseLogRecord[];
  customRootPath: string;
  lastImportedFile: string;
}

export interface OperationResult<T> {
  ok: boolean;
  data?: T;
  error?: string;
}

export interface ParsedCategory {
  name: string;
  path: string;
  parentPath: string | null;
  sortOrder: number;
}

export interface ParsedCommand {
  name: string;
  categoryPath: string;
  type: string;
  syntax: string;
  description: string;
  parameters: ParameterItem[];
  returnValue: string;
  exampleCode: string;
  notes: string;
  contentHtml: string;
  contentText: string;
  sourceFile: string;
  sourceLocal: string;
  exampleAvailable: boolean;
}

export interface ParsedDataset {
  categories: ParsedCategory[];
  commands: ParsedCommand[];
}

export interface CustomCommandInput {
  id?: number;
  name: string;
  type: string;
  syntax: string;
  description: string;
  parameters: ParameterItem[];
  returnValue: string;
  exampleCode: string;
  notes: string;
}

export interface BridgeApi {
  getSnapshot: () => Promise<AppSnapshot>;
  importChm: (explicitPath?: string) => Promise<OperationResult<AppSnapshot>>;
  toggleFavorite: (commandId: number) => Promise<AppSnapshot>;
  updateFavoriteNote: (commandId: number, note: string) => Promise<AppSnapshot>;
  saveCustomCommand: (payload: CustomCommandInput) => Promise<AppSnapshot>;
  deleteCustomCommand: (commandId: number) => Promise<AppSnapshot>;
  exportCustomCommands: () => Promise<{ ok: boolean; path?: string; message?: string }>;
  importCustomCommands: () => Promise<AppSnapshot>;
}

declare global {
  interface Window {
    m2guide: BridgeApi;
  }
}
