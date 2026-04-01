import path from "node:path";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type {
  AppSnapshot,
  CommandRecord,
  CustomCommandInput,
  FavoriteRecord,
  ParsedDataset,
  ParseLogRecord,
  ParameterItem
} from "../shared/types";

const CUSTOM_ROOT_NAME = "我的补充";
const CUSTOM_ROOT_PATH = `/${CUSTOM_ROOT_NAME}`;

function ensureDir(target: string) {
  fs.mkdirSync(target, { recursive: true });
}

function parseParameters(raw: string | null): ParameterItem[] {
  if (!raw) {
    return [];
  }

  try {
    return JSON.parse(raw) as ParameterItem[];
  } catch {
    return [];
  }
}

export class DatabaseService {
  private readonly db: DatabaseSync;

  constructor(databasePath: string) {
    ensureDir(path.dirname(databasePath));
    this.db = new DatabaseSync(databasePath);
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
    this.initialize();
  }

  initialize() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS categories (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        parent_id INTEGER REFERENCES categories(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        path TEXT NOT NULL UNIQUE,
        is_custom INTEGER NOT NULL DEFAULT 0,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS commands (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        type TEXT NOT NULL DEFAULT '文档',
        syntax TEXT NOT NULL DEFAULT '',
        description TEXT NOT NULL DEFAULT '',
        parameters TEXT,
        return_value TEXT NOT NULL DEFAULT '',
        example_code TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        content_html TEXT NOT NULL DEFAULT '',
        content_text TEXT NOT NULL DEFAULT '',
        source_file TEXT NOT NULL DEFAULT '',
        source_local TEXT NOT NULL DEFAULT '',
        is_custom INTEGER NOT NULL DEFAULT 0,
        example_available INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS favorites (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        command_id INTEGER NOT NULL UNIQUE REFERENCES commands(id) ON DELETE CASCADE,
        note TEXT NOT NULL DEFAULT '',
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS parse_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        file_name TEXT NOT NULL,
        status TEXT NOT NULL,
        total_categories INTEGER NOT NULL DEFAULT 0,
        total_commands INTEGER NOT NULL DEFAULT 0,
        error_message TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);

    const existing = this.db
      .prepare("SELECT id FROM categories WHERE path = ?")
      .get(CUSTOM_ROOT_PATH) as { id: number } | undefined;

    if (!existing) {
      this.db
        .prepare(
          `INSERT INTO categories (parent_id, name, path, is_custom, sort_order)
           VALUES (NULL, ?, ?, 1, 99999)`
        )
        .run(CUSTOM_ROOT_NAME, CUSTOM_ROOT_PATH);
    }
  }

  getSnapshot(): AppSnapshot {
    const categories = this.db
      .prepare(
        `SELECT
          id,
          parent_id AS parentId,
          name,
          path,
          is_custom AS isCustom,
          sort_order AS sortOrder
        FROM categories
        ORDER BY is_custom ASC, sort_order ASC, name COLLATE NOCASE ASC`
      )
      .all() as unknown as AppSnapshot["categories"];

    const commandsRows = this.db
      .prepare(
        `SELECT
          commands.id,
          commands.category_id AS categoryId,
          categories.name AS categoryName,
          categories.path AS categoryPath,
          commands.name,
          commands.type,
          commands.syntax,
          commands.description,
          commands.parameters,
          commands.return_value AS returnValue,
          commands.example_code AS exampleCode,
          commands.notes,
          commands.content_html AS contentHtml,
          commands.content_text AS contentText,
          commands.source_file AS sourceFile,
          commands.source_local AS sourceLocal,
          commands.is_custom AS isCustom,
          commands.example_available AS exampleAvailable,
          commands.created_at AS createdAt,
          commands.updated_at AS updatedAt
        FROM commands
        INNER JOIN categories ON categories.id = commands.category_id
        ORDER BY commands.is_custom DESC, commands.name COLLATE NOCASE ASC`
      )
      .all() as unknown as Array<Omit<CommandRecord, "parameters"> & { parameters: string | null }>;

    const commands: CommandRecord[] = commandsRows.map((row) => ({
      ...row,
      isCustom: Boolean(row.isCustom),
      exampleAvailable: Boolean(row.exampleAvailable),
      parameters: parseParameters(row.parameters)
    }));

    const favorites = this.db
      .prepare(
        `SELECT
          id,
          command_id AS commandId,
          note,
          sort_order AS sortOrder,
          created_at AS createdAt
        FROM favorites
        ORDER BY sort_order ASC, created_at ASC`
      )
      .all() as unknown as FavoriteRecord[];

    const parseLogs = this.db
      .prepare(
        `SELECT
          id,
          file_name AS fileName,
          status,
          total_categories AS totalCategories,
          total_commands AS totalCommands,
          error_message AS errorMessage,
          created_at AS createdAt
        FROM parse_logs
        ORDER BY id DESC
        LIMIT 20`
      )
      .all() as unknown as ParseLogRecord[];

    const lastImportedFile = (
      this.db.prepare("SELECT value FROM settings WHERE key = 'last_imported_file'").get() as
        | { value: string }
        | undefined
    )?.value ?? "";

    return {
      categories,
      commands,
      favorites,
      parseLogs,
      customRootPath: CUSTOM_ROOT_PATH,
      lastImportedFile
    };
  }

  importDataset(fileName: string, dataset: ParsedDataset) {
    this.runTransaction(() => {
      this.db.prepare("DELETE FROM commands WHERE is_custom = 0").run();
      this.db.prepare("DELETE FROM categories WHERE is_custom = 0").run();

      const customRootId = this.ensureCustomRootCategory();
      const categoryIds = new Map<string, number>([[CUSTOM_ROOT_PATH, customRootId]]);

      const insertCategory = this.db.prepare(
        `INSERT INTO categories (parent_id, name, path, is_custom, sort_order)
         VALUES (?, ?, ?, 0, ?)`
      );

      for (const category of dataset.categories) {
        const existingCategoryId = categoryIds.get(category.path);
        if (existingCategoryId) {
          continue;
        }

        const parentId = category.parentPath ? categoryIds.get(category.parentPath) ?? null : null;
        const result = insertCategory.run(parentId, category.name, category.path, category.sortOrder);
        categoryIds.set(category.path, Number(result.lastInsertRowid));
      }

      const insertCommand = this.db.prepare(
        `INSERT INTO commands (
           category_id,
           name,
           type,
           syntax,
           description,
           parameters,
           return_value,
           example_code,
           notes,
           content_html,
           content_text,
           source_file,
           source_local,
           is_custom,
           example_available
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
      );

      for (const command of dataset.commands) {
        const categoryId = categoryIds.get(command.categoryPath);
        if (!categoryId) {
          continue;
        }

        insertCommand.run(
          categoryId,
          command.name,
          command.type,
          command.syntax,
          command.description,
          JSON.stringify(command.parameters),
          command.returnValue,
          command.exampleCode,
          command.notes,
          command.contentHtml,
          command.contentText,
          command.sourceFile,
          command.sourceLocal,
          command.exampleAvailable ? 1 : 0
        );
      }

      this.db
        .prepare(
          `INSERT INTO parse_logs (file_name, status, total_categories, total_commands, error_message)
           VALUES (?, 'success', ?, ?, '')`
        )
        .run(fileName, dataset.categories.length, dataset.commands.length);

      this.upsertSetting("last_imported_file", fileName);
    });
  }

  logImportFailure(fileName: string, errorMessage: string) {
    this.db
      .prepare(
        `INSERT INTO parse_logs (file_name, status, total_categories, total_commands, error_message)
         VALUES (?, 'failed', 0, 0, ?)`
      )
      .run(fileName, errorMessage);
  }

  toggleFavorite(commandId: number) {
    const existing = this.db
      .prepare("SELECT id FROM favorites WHERE command_id = ?")
      .get(commandId) as { id: number } | undefined;

    if (existing) {
      this.db.prepare("DELETE FROM favorites WHERE command_id = ?").run(commandId);
      return;
    }

    const maxSort = this.db.prepare("SELECT COALESCE(MAX(sort_order), 0) AS maxSort FROM favorites").get() as {
      maxSort: number;
    };

    this.db
      .prepare("INSERT INTO favorites (command_id, note, sort_order) VALUES (?, '', ?)")
      .run(commandId, maxSort.maxSort + 1);
  }

  updateFavoriteNote(commandId: number, note: string) {
    this.db.prepare("UPDATE favorites SET note = ? WHERE command_id = ?").run(note.trim(), commandId);
  }

  saveCustomCommand(payload: CustomCommandInput) {
    const customRootId = this.ensureCustomRootCategory();
    const serializedParameters = JSON.stringify(payload.parameters ?? []);

    if (payload.id) {
      this.db
        .prepare(
          `UPDATE commands
           SET
             category_id = ?,
             name = ?,
             type = ?,
             syntax = ?,
             description = ?,
             parameters = ?,
             return_value = ?,
             example_code = ?,
             notes = ?,
             content_html = '',
             content_text = ?,
             source_file = '',
             source_local = '',
             is_custom = 1,
             example_available = ?,
             updated_at = CURRENT_TIMESTAMP
           WHERE id = ? AND is_custom = 1`
        )
        .run(
          customRootId,
          payload.name.trim(),
          payload.type.trim() || "自定义",
          payload.syntax.trim(),
          payload.description.trim(),
          serializedParameters,
          payload.returnValue.trim(),
          payload.exampleCode,
          payload.notes,
          [payload.description, payload.syntax, payload.exampleCode, payload.notes].filter(Boolean).join("\n"),
          payload.exampleCode.trim() ? 1 : 0,
          payload.id
        );
      return;
    }

    this.db
      .prepare(
        `INSERT INTO commands (
           category_id,
           name,
           type,
           syntax,
           description,
           parameters,
           return_value,
           example_code,
           notes,
           content_html,
           content_text,
           source_file,
           source_local,
           is_custom,
           example_available
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, '', '', 1, ?)`
      )
      .run(
        customRootId,
        payload.name.trim(),
        payload.type.trim() || "自定义",
        payload.syntax.trim(),
        payload.description.trim(),
        serializedParameters,
        payload.returnValue.trim(),
        payload.exampleCode,
        payload.notes,
        [payload.description, payload.syntax, payload.exampleCode, payload.notes].filter(Boolean).join("\n"),
        payload.exampleCode.trim() ? 1 : 0
      );
  }

  deleteCustomCommand(commandId: number) {
    this.db.prepare("DELETE FROM commands WHERE id = ? AND is_custom = 1").run(commandId);
  }

  exportCustomCommands(filePath: string) {
    const rows = this.db
      .prepare(
        `SELECT
          id,
          name,
          type,
          syntax,
          description,
          parameters,
          return_value AS returnValue,
          example_code AS exampleCode,
          notes
        FROM commands
        WHERE is_custom = 1
        ORDER BY updated_at DESC`
      )
      .all() as unknown as Array<
        Omit<CustomCommandInput, "parameters"> & { parameters: string | null }
      >;

    const payload = rows.map((row) => ({
      ...row,
      parameters: parseParameters(row.parameters)
    }));

    fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), "utf8");
  }

  importCustomCommands(filePath: string) {
    const raw = fs.readFileSync(filePath, "utf8");
    const list = JSON.parse(raw) as CustomCommandInput[];

    this.runTransaction(() => {
      for (const item of list) {
        if (!item?.name?.trim()) {
          continue;
        }

        const existing = this.db
          .prepare("SELECT id FROM commands WHERE is_custom = 1 AND name = ?")
          .get(item.name.trim()) as { id: number } | undefined;

        if (existing) {
          this.saveCustomCommand({ ...item, id: existing.id });
        } else {
          this.saveCustomCommand(item);
        }
      }
    });
  }

  private runTransaction<T>(action: () => T) {
    this.db.exec("BEGIN");
    try {
      const result = action();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
  private ensureCustomRootCategory() {
    const row = this.db
      .prepare("SELECT id FROM categories WHERE path = ?")
      .get(CUSTOM_ROOT_PATH) as { id: number } | undefined;

    if (row) {
      return row.id;
    }

    const result = this.db
      .prepare(
        `INSERT INTO categories (parent_id, name, path, is_custom, sort_order)
         VALUES (NULL, ?, ?, 1, 99999)`
      )
      .run(CUSTOM_ROOT_NAME, CUSTOM_ROOT_PATH);

    return Number(result.lastInsertRowid);
  }

  private upsertSetting(key: string, value: string) {
    this.db
      .prepare(
        `INSERT INTO settings (key, value, updated_at)
         VALUES (?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(key) DO UPDATE SET
           value = excluded.value,
           updated_at = CURRENT_TIMESTAMP`
      )
      .run(key, value);
  }
}







