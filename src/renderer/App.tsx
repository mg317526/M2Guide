import {
  App as AntdApp,
  Badge,
  Button,
  Card,
  Drawer,
  Empty,
  Input,
  Layout,
  Popconfirm,
  Space,
  Spin,
  Statistic,
  Table,
  Tag,
  Tree,
  Typography
} from "antd";
import type { InputRef } from "antd";
import type { ColumnsType } from "antd/es/table";
import {
  BookOutlined,
  DatabaseOutlined,
  DownloadOutlined,
  FolderOpenOutlined,
  ImportOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  PlusOutlined,
  SearchOutlined,
  StarFilled,
  StarOutlined,
  UploadOutlined
} from "@ant-design/icons";
import { Fragment, startTransition, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { AppSnapshot, CategoryRecord, CommandRecord, CustomCommandInput } from "../shared/types";
import { CustomCommandModal } from "./components/CustomCommandModal";
import { matchesKeyword, scoreMatch } from "./lib/search";
import { useUiStore } from "./store/useUiStore";

const { Header, Content } = Layout;
const { Text, Title, Paragraph } = Typography;
const SAMPLE_CHM_PATH = "E:\\M2Guide\\996M2\u5f15\u64cePC\u7aef\u5e2e\u52a9\u6587\u6863.chm";
const MAIN_PAGE_SIZE = 14;
const FAVORITES_PAGE_SIZE = 12;
const ALL_CATEGORIES = "\u5168\u90e8\u5206\u7c7b";

interface TreeNode {
  key: string;
  title: React.ReactNode;
  children?: TreeNode[];
}

function getAncestorPaths(categoryPath: string) {
  const segments = categoryPath.split("/").filter(Boolean);
  return segments.map((_, index) => `/${segments.slice(0, index + 1).join("/")}`);
}

function decodeHtmlEntities(text: string) {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&gt;/gi, ">")
    .replace(/&lt;/gi, "<")
    .replace(/&amp;/gi, "&")
    .replace(/\u00a0/g, " ");
}

function cleanDisplayText(text: string) {
  return decodeHtmlEntities(text)
    .replace(/\r/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function formatCategoryPath(categoryPath: string) {
  const value = categoryPath.replace(/^\//, "").split("/").join(" / ").trim();
  return value || ALL_CATEGORIES;
}

function resolveDisplaySyntax(command: CommandRecord) {
  const directSyntax = cleanDisplayText(command.syntax);
  if (directSyntax && !/^#(?:IF|ACT|ELSE|SAY)$/i.test(directSyntax)) {
    return directSyntax;
  }

  const contentLines = cleanDisplayText(command.contentText)
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const formatLine = contentLines.find((line) => /^\u683c\u5f0f[:\uff1a]/.test(line));
  if (formatLine) {
    return formatLine.replace(/^\u683c\u5f0f[:\uff1a]\s*/i, "").trim();
  }

  return directSyntax;
}

function buildCategoryCommandCountMap(categories: CategoryRecord[], commands: CommandRecord[]) {
  const countMap = new Map<string, number>();

  for (const category of categories) {
    countMap.set(category.path, 0);
  }

  for (const command of commands) {
    let currentPath = "";
    const segments = command.categoryPath.split("/").filter(Boolean);
    for (const segment of segments) {
      currentPath = `${currentPath}/${segment}`;
      countMap.set(currentPath, (countMap.get(currentPath) ?? 0) + 1);
    }
  }

  return countMap;
}

function buildTree(categories: CategoryRecord[], categoryCommandCounts: Map<string, number>) {
  const nodeMap = new Map<string, TreeNode>();
  const categoryMap = new Map<number, CategoryRecord>();
  const roots: TreeNode[] = [];

  for (const category of categories) {
    categoryMap.set(category.id, category);
    nodeMap.set(category.path, {
      key: category.path,
      title: (
        <div className="tree-node-title">
          <span className="tree-node-label">{category.name}</span>
          <span className="tree-node-count">{categoryCommandCounts.get(category.path) ?? 0}</span>
        </div>
      ),
      children: []
    });
  }

  for (const category of categories) {
    const currentNode = nodeMap.get(category.path);
    if (!currentNode) {
      continue;
    }

    if (!category.parentId) {
      roots.push(currentNode);
      continue;
    }

    const parent = categoryMap.get(category.parentId);
    if (!parent) {
      roots.push(currentNode);
      continue;
    }

    nodeMap.get(parent.path)?.children?.push(currentNode);
  }

  return roots;
}

function sortCommands(commands: CommandRecord[], searchText: string, favoriteIds: Set<number>) {
  const keyword = searchText.trim();
  return [...commands].sort((left, right) => {
    const leftFavorite = favoriteIds.has(left.id) ? 1 : 0;
    const rightFavorite = favoriteIds.has(right.id) ? 1 : 0;
    if (leftFavorite !== rightFavorite) {
      return rightFavorite - leftFavorite;
    }

    const leftScore = scoreMatch([left.name, left.type, left.description, left.contentText], keyword);
    const rightScore = scoreMatch([right.name, right.type, right.description, right.contentText], keyword);
    if (leftScore !== rightScore) {
      return rightScore - leftScore;
    }

    return left.name.localeCompare(right.name, "zh-CN");
  });
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function renderHighlightedText(text: string, terms: string[]) {
  const displayText = text ?? "";
  const effectiveTerms = Array.from(
    new Set(
      terms
        .map((term) => term.trim())
        .filter((term) => term.length >= 2)
        .sort((left, right) => right.length - left.length)
    )
  );

  if (!displayText || !effectiveTerms.length) {
    return displayText;
  }

  const pattern = new RegExp(`(${effectiveTerms.map(escapeRegExp).join("|")})`, "gi");
  const parts = displayText.split(pattern);

  return parts.map((part, index) => {
    const matchedTerm = effectiveTerms.find((term) => term.toLowerCase() === part.toLowerCase());
    if (!matchedTerm) {
      return <Fragment key={`${part}-${index}`}>{part}</Fragment>;
    }
    return <mark key={`${part}-${index}`}>{part}</mark>;
  });
}

function highlight(text: string, keyword: string) {
  const normalizedKeyword = keyword.trim();
  if (!normalizedKeyword || normalizedKeyword.includes("*") || normalizedKeyword.includes("?")) {
    return text;
  }

  return renderHighlightedText(text, [normalizedKeyword]);
}

function buildCommandHighlightTerms(command: CommandRecord, searchText: string) {
  const syntaxText = resolveDisplaySyntax(command);
  const syntaxTokens = syntaxText.match(/[#@][A-Za-z0-9_]+|[A-Z][A-Z0-9_]{2,}/g) ?? [];
  const terms = new Set<string>();

  if (command.name.trim()) {
    terms.add(command.name.trim());
  }

  const firstToken = syntaxText.split(/\s+/).find(Boolean);
  if (firstToken) {
    terms.add(firstToken);
  }

  for (const token of syntaxTokens) {
    terms.add(token);
  }

  const searchKeyword = searchText.trim();
  if (searchKeyword && !searchKeyword.includes("*") && !searchKeyword.includes("?")) {
    terms.add(searchKeyword);
  }

  return [...terms].filter((term) => term.length >= 2).slice(0, 8);
}

const SCRIPT_OPCODE_SET = new Set([
  "MOV",
  "MOVE",
  "INC",
  "DEC",
  "ADD",
  "SUB",
  "MUL",
  "DIV",
  "MOD",
  "CMP",
  "JMP",
  "JE",
  "JNE",
  "JG",
  "JGE",
  "JL",
  "JLE",
  "CALL",
  "RET",
  "PUSH",
  "POP",
  "SENDMSG",
  "SET",
  "SETITEMBIND",
  "GET",
  "LOAD",
  "SAVE",
  "KILL",
  "GIVE",
  "TAKE",
  "MOVEX",
  "MOVR",
  "MOVI",
  "CHECKITEMBIND",
  "BATCHDELAY",
  "ADDBATCH"
]);

function renderCodeLikeCpp(text: string, highlightTerms: string[]) {
  const lines = cleanDisplayText(text).split("\n");
  const termSet = new Set(highlightTerms.map((item) => item.toLowerCase()));

  const tokenize = (line: string) => line.match(/#[A-Za-z_]+|[@$]?[A-Za-z_][\w.]*|<[^>\n]+>|\d+|[^\s]+/g) ?? [];

  return (
    <code className="cpp-code-shell">
      {lines.map((line, lineIndex) => {
        const tokens = tokenize(line);
        const renderedLine = tokens.length
          ? tokens.map((token, tokenIndex) => {
              const normalizedToken = token.toUpperCase();
              const rawLower = token.toLowerCase();
              let className = "code-token";

              if (/^#/.test(token)) {
                className = "code-token code-token--directive";
              } else if (SCRIPT_OPCODE_SET.has(normalizedToken)) {
                className = "code-token code-token--opcode";
              } else if (/^(S\d+|A\d+|D\d+)$/i.test(token)) {
                className = "code-token code-token--register";
              } else if (/^<[^>\n]+>$/.test(token)) {
                className = "code-token code-token--placeholder";
              } else if (/^\d+$/.test(token)) {
                className = "code-token code-token--number";
              }

              if (termSet.has(rawLower)) {
                className += " code-token--focus";
              }

              return (
                <Fragment key={`token-${lineIndex}-${tokenIndex}`}>
                  <span className={className}>{token}</span>
                  {tokenIndex < tokens.length - 1 ? " " : ""}
                </Fragment>
              );
            })
          : "\u00a0";

        return (
          <Fragment key={`line-${lineIndex}`}>
            {renderedLine}
            {lineIndex < lines.length - 1 ? "\n" : null}
          </Fragment>
        );
      })}
    </code>
  );
}

function filterCommands(
  commands: CommandRecord[],
  selectedCategoryPath: string | null,
  searchText: string,
  onlyIds?: Set<number>
) {
  const keyword = searchText.trim();
  return commands.filter((command) => {
    if (onlyIds && !onlyIds.has(command.id)) {
      return false;
    }

    if (selectedCategoryPath && !command.categoryPath.startsWith(selectedCategoryPath)) {
      return false;
    }

    if (!keyword) {
      return true;
    }

    const fields = [
      command.name,
      command.type,
      command.description,
      command.syntax,
      command.contentText,
      command.categoryPath,
      command.notes,
      command.exampleCode
    ];

    return fields.some((field) => matchesKeyword(field, keyword));
  });
}

function findCommand(snapshot: AppSnapshot | null, id: number | null) {
  if (!snapshot || !id) {
    return null;
  }

  return snapshot.commands.find((command) => command.id === id) ?? null;
}

function extractCommandStats(snapshot: AppSnapshot | null, favoriteIds: Set<number>) {
  return {
    commands: snapshot?.commands.length ?? 0,
    favorites: favoriteIds.size,
    categories: snapshot?.categories.length ?? 0,
    customs: snapshot?.commands.filter((command) => command.isCustom).length ?? 0
  };
}

function resetTableScroll(wrapper: HTMLDivElement | null) {
  const tableBody =
    wrapper?.querySelector<HTMLElement>(".ant-table-body") ??
    wrapper?.querySelector<HTMLElement>(".ant-table-content");
  if (tableBody) {
    tableBody.scrollTop = 0;
  }
}

function isTypingTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) {
    return false;
  }

  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

export function App() {
  const { message } = AntdApp.useApp();
  const location = useLocation();
  const navigate = useNavigate();
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [importing, setImporting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [detailOpen, setDetailOpen] = useState(false);
  const [favoriteNotesSaving, setFavoriteNotesSaving] = useState<number | null>(null);
  const [treeCollapsed, setTreeCollapsed] = useState(false);
  const [expandedKeys, setExpandedKeys] = useState<string[]>([]);
  const [commandPage, setCommandPage] = useState(1);
  const [favoritesPage, setFavoritesPage] = useState(1);
  const commandTableRef = useRef<HTMLDivElement | null>(null);
  const favoritesTableRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<InputRef>(null);
  const {
    selectedCategoryPath,
    activeCommandId,
    searchText,
    customModalOpen,
    editingCustomCommandId,
    setSelectedCategoryPath,
    setActiveCommandId,
    setSearchText,
    openCustomModal,
    closeCustomModal
  } = useUiStore();
  const deferredSearchText = useDeferredValue(searchText);

  const favoriteIds = useMemo(() => new Set((snapshot?.favorites ?? []).map((item) => item.commandId)), [snapshot]);
  const categoryCommandCounts = useMemo(
    () => buildCategoryCommandCountMap(snapshot?.categories ?? [], snapshot?.commands ?? []),
    [snapshot]
  );
  const treeData = useMemo(
    () => buildTree(snapshot?.categories ?? [], categoryCommandCounts),
    [snapshot, categoryCommandCounts]
  );
  const stats = useMemo(() => extractCommandStats(snapshot, favoriteIds), [snapshot, favoriteIds]);

  const visibleCommands = useMemo(() => {
    const base = filterCommands(snapshot?.commands ?? [], selectedCategoryPath, deferredSearchText);
    return sortCommands(base, deferredSearchText, favoriteIds);
  }, [snapshot, selectedCategoryPath, deferredSearchText, favoriteIds]);

  const favoriteCommands = useMemo(() => {
    const filtered = filterCommands(snapshot?.commands ?? [], null, deferredSearchText, favoriteIds);
    return sortCommands(filtered, deferredSearchText, favoriteIds);
  }, [snapshot, deferredSearchText, favoriteIds]);

  const activeCommand = findCommand(snapshot, activeCommandId);
  const editingCommand = findCommand(snapshot, editingCustomCommandId);
  const latestLog = snapshot?.parseLogs?.[0] ?? null;
  const selectedCategory = useMemo(
    () => snapshot?.categories.find((category) => category.path === selectedCategoryPath) ?? null,
    [snapshot, selectedCategoryPath]
  );
  const workspaceClassName = treeCollapsed ? "workspace-grid workspace-grid--tree-collapsed" : "workspace-grid";
  const currentScopeLabel = selectedCategory ? formatCategoryPath(selectedCategory.path) : ALL_CATEGORIES;
  const currentScopeCount = selectedCategoryPath
    ? categoryCommandCounts.get(selectedCategoryPath) ?? 0
    : snapshot?.commands.length ?? 0;

  async function refreshSnapshot(nextSnapshot?: AppSnapshot) {
    const data = nextSnapshot ?? (await window.m2guide.getSnapshot());
    setSnapshot(data);
    return data;
  }

  useEffect(() => {
    refreshSnapshot()
      .catch((error) => {
        message.error(error instanceof Error ? error.message : "\u521d\u59cb\u5316\u5931\u8d25");
      })
      .finally(() => setLoading(false));
  }, [message]);

  useEffect(() => {
    setCommandPage(1);
    resetTableScroll(commandTableRef.current);
  }, [selectedCategoryPath, deferredSearchText]);

  useEffect(() => {
    setFavoritesPage(1);
    resetTableScroll(favoritesTableRef.current);
  }, [deferredSearchText]);

  useEffect(() => {
    const currentList = location.pathname === "/favorites" ? favoriteCommands : visibleCommands;
    if (!currentList.length) {
      setActiveCommandId(null);
      setDetailOpen(false);
      return;
    }

    if (!activeCommandId || !currentList.some((command) => command.id === activeCommandId)) {
      startTransition(() => setActiveCommandId(currentList[0].id));
    }
  }, [activeCommandId, favoriteCommands, location.pathname, setActiveCommandId, visibleCommands]);

  useEffect(() => {
    if (detailOpen && !activeCommand) {
      setDetailOpen(false);
    }
  }, [activeCommand, detailOpen]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
        event.preventDefault();
        searchInputRef.current?.focus({
          cursor: "all"
        });
        return;
      }

      if (event.key === "Escape" && searchText) {
        event.preventDefault();
        setSearchText("");
        return;
      }

      if (isTypingTarget(event.target)) {
        return;
      }

      const commandPool = location.pathname === "/favorites" ? favoriteCommands : visibleCommands;
      if (!commandPool.length) {
        return;
      }

      const currentIndex = commandPool.findIndex((command) => command.id === activeCommandId);

      if (event.key === "ArrowDown") {
        event.preventDefault();
        const nextCommand = commandPool[Math.min(currentIndex + 1, commandPool.length - 1)] ?? commandPool[0];
        startTransition(() => setActiveCommandId(nextCommand.id));
      }

      if (event.key === "ArrowUp") {
        event.preventDefault();
        const nextCommand = commandPool[Math.max(currentIndex - 1, 0)] ?? commandPool[0];
        startTransition(() => setActiveCommandId(nextCommand.id));
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activeCommandId, favoriteCommands, location.pathname, searchText, setActiveCommandId, setSearchText, visibleCommands]);

  async function handleImport(explicitPath?: string) {
    setImporting(true);
    try {
      const result = await window.m2guide.importChm(explicitPath);
      if (!result.ok) {
        if (result.data) {
          await refreshSnapshot(result.data);
        }
        message.error(result.error || "\u5bfc\u5165\u5931\u8d25");
        return;
      }

      const nextSnapshot = result.data;
      if (!nextSnapshot) {
        message.error("\u5bfc\u5165\u5931\u8d25");
        return;
      }

      await refreshSnapshot(nextSnapshot);
      setSelectedCategoryPath(null);
      setExpandedKeys([]);
      const importedFirst =
        nextSnapshot.commands.find((command) => !command.isCustom) ?? nextSnapshot.commands[0] ?? null;

      startTransition(() => {
        if (importedFirst) {
          setActiveCommandId(importedFirst.id);
        }
      });

      message.success(`\u5bfc\u5165\u5b8c\u6210\uff0c\u5171\u8f7d\u5165 ${nextSnapshot.commands.length} \u6761\u6587\u6863\u9879`);
    } catch (error) {
      message.error(error instanceof Error ? error.message : "\u5bfc\u5165\u5931\u8d25");
    } finally {
      setImporting(false);
    }
  }

  async function handleToggleFavorite(commandId: number) {
    const nextSnapshot = await window.m2guide.toggleFavorite(commandId);
    await refreshSnapshot(nextSnapshot);
  }

  async function handleSaveFavoriteNote(commandId: number, note: string) {
    setFavoriteNotesSaving(commandId);
    try {
      const nextSnapshot = await window.m2guide.updateFavoriteNote(commandId, note);
      await refreshSnapshot(nextSnapshot);
      message.success("\u5907\u6ce8\u5df2\u66f4\u65b0");
    } finally {
      setFavoriteNotesSaving(null);
    }
  }

  async function handleSubmitCustomCommand(payload: CustomCommandInput) {
    setSaving(true);
    try {
      const nextSnapshot = await window.m2guide.saveCustomCommand(payload);
      await refreshSnapshot(nextSnapshot);
      const savedCommand = payload.id
        ? nextSnapshot.commands.find((command) => command.id === payload.id)
        : nextSnapshot.commands.find((command) => command.isCustom && command.name === payload.name);

      if (savedCommand) {
        startTransition(() => {
          setSelectedCategoryPath(savedCommand.categoryPath);
          setExpandedKeys(getAncestorPaths(savedCommand.categoryPath));
          setActiveCommandId(savedCommand.id);
        });
      }

      closeCustomModal();
      message.success(payload.id ? "\u81ea\u5b9a\u4e49\u6307\u4ee4\u5df2\u66f4\u65b0" : "\u81ea\u5b9a\u4e49\u6307\u4ee4\u5df2\u65b0\u589e");
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteCustomCommand(commandId: number) {
    const nextSnapshot = await window.m2guide.deleteCustomCommand(commandId);
    await refreshSnapshot(nextSnapshot);
    message.success("\u81ea\u5b9a\u4e49\u6307\u4ee4\u5df2\u5220\u9664");
  }

  async function handleExportCustom() {
    const result = await window.m2guide.exportCustomCommands();
    if (result.ok) {
      message.success(`\u5df2\u5bfc\u51fa\u5230 ${result.path}`);
      return;
    }

    if (result.message) {
      message.info(result.message);
    }
  }

  async function handleImportCustom() {
    const nextSnapshot = await window.m2guide.importCustomCommands();
    await refreshSnapshot(nextSnapshot);
    message.success("\u81ea\u5b9a\u4e49\u6307\u4ee4\u5df2\u5bfc\u5165");
  }

  const columns: ColumnsType<CommandRecord> = [
    {
      title: "\u6307\u4ee4",
      dataIndex: "name",
      key: "name",
      width: 360,
      render: (_, command) => {
        const summary = cleanDisplayText(command.description || command.contentText).slice(0, 84);
        return (
          <div className="command-list-cell">
            <div className="command-name-row">
              <span className="command-name-text">{highlight(command.name, deferredSearchText)}</span>
              {command.isCustom ? <Tag color="gold">{"\u81ea\u5b9a\u4e49"}</Tag> : null}
            </div>
            {summary ? <span className="command-summary-text">{highlight(summary, deferredSearchText)}</span> : null}
          </div>
        );
      }
    },
    {
      title: "\u7c7b\u578b",
      dataIndex: "type",
      key: "type",
      width: 110,
      render: (value: string) => <Tag className="command-type-tag">{value}</Tag>
    },
    {
      title: "\u5206\u7c7b",
      dataIndex: "categoryName",
      key: "categoryName",
      ellipsis: true,
      render: (value: string, command) => (
        <span title={formatCategoryPath(command.categoryPath)}>{highlight(value, deferredSearchText)}</span>
      )
    },
    {
      title: "\u6536\u85cf",
      key: "favorite",
      width: 82,
      align: "center",
      render: (_, command) => (
        <Button
          type="text"
          icon={favoriteIds.has(command.id) ? <StarFilled /> : <StarOutlined />}
          onClick={(event) => {
            event.stopPropagation();
            void handleToggleFavorite(command.id);
          }}
        />
      )
    },
    {
      title: "\u793a\u4f8b",
      dataIndex: "exampleAvailable",
      key: "exampleAvailable",
      width: 96,
      render: (value: boolean) => <Badge status={value ? "success" : "default"} text={value ? "\u6709" : "\u65e0"} />
    }
  ];

  if (loading) {
    return (
      <div className="loading-shell">
        <Spin size="large" />
      </div>
    );
  }

  return (
    <Layout className="app-shell">
      <Header className="app-header">
        <div className="hero-panel">
          <div>
            <Space align="center" size={14}>
              <div className="hero-logo">M2</div>
              <div>
                <Text className="hero-eyebrow">Legend Engine Knowledge Base</Text>
                <Title level={2}>{"M2 \u5f15\u64ce\u6307\u5357\u52a9\u624b"}</Title>
                <Text type="secondary" className="hero-description">
                  {"\u628a\u539f\u672c\u96be\u68c0\u7d22\u7684\u5e2e\u52a9\u6587\u6863\u8f6c\u6210\u7ed3\u6784\u5316\u672c\u5730\u77e5\u8bc6\u5e93\uff0c\u652f\u6301\u5206\u7c7b\u6d4f\u89c8\u3001\u6a21\u7cca\u641c\u7d22\u3001\u6536\u85cf\u548c\u81ea\u5b9a\u4e49\u8865\u5145\u3002"}
                </Text>
              </div>
            </Space>

            <div className="hero-actions">
              <Button type="primary" icon={<ImportOutlined />} loading={importing} onClick={() => void handleImport()}>
                {"\u5bfc\u5165 CHM"}
              </Button>
              <Button icon={<FolderOpenOutlined />} onClick={() => void handleImport(SAMPLE_CHM_PATH)}>
                {"\u5bfc\u5165\u4ed3\u5e93\u793a\u4f8b\u6587\u6863"}
              </Button>
              <Button icon={<PlusOutlined />} onClick={() => openCustomModal()}>
                {"\u65b0\u589e\u81ea\u5b9a\u4e49\u6307\u4ee4"}
              </Button>
              <Button icon={<UploadOutlined />} onClick={() => void handleImportCustom()}>
                {"\u5bfc\u5165\u81ea\u5b9a\u4e49"}
              </Button>
              <Button icon={<DownloadOutlined />} onClick={() => void handleExportCustom()}>
                {"\u5bfc\u51fa\u81ea\u5b9a\u4e49"}
              </Button>
              <Button icon={<StarOutlined />} onClick={() => navigate("/favorites")}>
                {"\u6211\u7684\u6536\u85cf"}
              </Button>
              {location.pathname === "/favorites" ? <Button onClick={() => navigate("/")}>{"\u8fd4\u56de\u4e3b\u9875"}</Button> : null}
            </div>
          </div>

          <div className="stats-strip">
            <Card className="stats-card" bordered={false}>
              <Statistic title={"\u6587\u6863\u9879"} value={stats.commands} prefix={<BookOutlined />} />
            </Card>
            <Card className="stats-card" bordered={false}>
              <Statistic title={"\u5206\u7c7b"} value={stats.categories} prefix={<DatabaseOutlined />} />
            </Card>
            <Card className="stats-card" bordered={false}>
              <Statistic title={"\u6536\u85cf"} value={stats.favorites} prefix={<StarFilled />} />
            </Card>
            <Card className="stats-card" bordered={false}>
              <Statistic title={"\u81ea\u5b9a\u4e49"} value={stats.customs} prefix={<PlusOutlined />} />
            </Card>
          </div>
        </div>
      </Header>

      <Content className="app-content">
        <div className="toolbar-panel">
          <div className="toolbar-head">
            <div>
              <Text className="toolbar-eyebrow">{"\u5168\u5c40\u68c0\u7d22"}</Text>
              <Title level={4} className="toolbar-title">
                {"\u641c\u547d\u4ee4\u3001\u914d\u7f6e\u9879\u3001\u811a\u672c\u8bf4\u660e\u548c\u793a\u4f8b"}
              </Title>
            </div>
            <div className="shortcut-cluster">
              <span className="shortcut-chip">
                <kbd>Ctrl</kbd>
                <kbd>F</kbd>
              </span>
              <Text type="secondary">{"\u805a\u7126\u641c\u7d22"}</Text>
            </div>
          </div>

          <Input
            ref={searchInputRef}
            size="large"
            prefix={<SearchOutlined />}
            placeholder={"\u641c\u7d22\u6307\u4ee4\u3001\u914d\u7f6e\u9879\u3001\u793a\u4f8b\u4ee3\u7801\u3001\u63cf\u8ff0\u3002\u652f\u6301 * \u548c ? \u901a\u914d\u7b26"}
            value={searchText}
            onChange={(event) => setSearchText(event.target.value)}
            onPressEnter={() => {
              if (visibleCommands[0]) {
                startTransition(() => setActiveCommandId(visibleCommands[0].id));
              }
            }}
          />

          <div className="toolbar-foot">
            <Space wrap>
              {["\u914d\u7f6e", "\u529f\u80fd", "\u547d\u4ee4", "\u811a\u672c", "\u65e5\u5fd7"].map((keyword) => (
                <Button key={keyword} className="filter-chip" onClick={() => setSearchText(keyword)}>
                  {keyword}
                </Button>
              ))}
              {searchText ? <Button onClick={() => setSearchText("")}>{"\u6e05\u7a7a\u641c\u7d22"}</Button> : null}
            </Space>
            <Text type="secondary" className="toolbar-meta">
              {`\u5f53\u524d\u8303\u56f4\uff1a${currentScopeLabel} \u00b7 ${location.pathname === "/favorites" ? favoriteCommands.length : visibleCommands.length} \u6761\u7ed3\u679c`}
            </Text>
          </div>
        </div>

        {!snapshot?.commands.length ? (
          <Card className="empty-state-card">
            <Empty description={"\u8fd8\u6ca1\u6709\u5bfc\u5165\u4efb\u4f55 CHM \u6587\u6863\u3002\u5148\u5bfc\u5165 996M2 \u5f15\u64ce\u5e2e\u52a9\u6587\u6863\uff0c\u518d\u5f00\u59cb\u6d4f\u89c8\u548c\u68c0\u7d22\u3002"}>
              <Space>
                <Button type="primary" onClick={() => void handleImport()}>
                  {"\u9009\u62e9 CHM \u6587\u4ef6"}
                </Button>
                <Button onClick={() => void handleImport(SAMPLE_CHM_PATH)}>{"\u5bfc\u5165\u4ed3\u5e93\u793a\u4f8b\u6587\u6863"}</Button>
              </Space>
            </Empty>
          </Card>
        ) : location.pathname === "/favorites" ? (
          <div className="favorites-page">
            <div className="favorites-main" ref={favoritesTableRef}>
              <Card className="panel-card favorites-card" title={"\u6211\u7684\u6536\u85cf"} extra={<Text type="secondary">{`\u5171 ${favoriteCommands.length} \u6761`}</Text>}>
                <Table
                  rowKey="id"
                  tableLayout="fixed"
                  columns={[
                    ...columns.filter((column) => column.key !== "favorite"),
                    {
                      title: "\u5907\u6ce8",
                      key: "note",
                      render: (_, command) => {
                        const favorite = snapshot.favorites.find((item) => item.commandId === command.id);
                        return (
                          <Input
                            defaultValue={favorite?.note ?? ""}
                            placeholder={"\u6dfb\u52a0\u5907\u6ce8\u6807\u7b7e"}
                            disabled={favoriteNotesSaving === command.id}
                            onBlur={(event) => void handleSaveFavoriteNote(command.id, event.target.value)}
                          />
                        );
                      }
                    },
                    {
                      title: "\u64cd\u4f5c",
                      key: "actions",
                      width: 180,
                      render: (_, command) => (
                        <Space>
                          <Button
                            onClick={(event) => {
                              event.stopPropagation();
                              startTransition(() => setActiveCommandId(command.id));
                            }}
                          >
                            {"\u67e5\u770b"}
                          </Button>
                          <Button
                            onClick={(event) => {
                              event.stopPropagation();
                              void handleToggleFavorite(command.id);
                            }}
                          >
                            {"\u53d6\u6d88\u6536\u85cf"}
                          </Button>
                        </Space>
                      )
                    }
                  ]}
                  dataSource={favoriteCommands}
                  pagination={{
                    current: favoritesPage,
                    pageSize: FAVORITES_PAGE_SIZE,
                    onChange: (page) => setFavoritesPage(page),
                    showSizeChanger: false
                  }}
                  onRow={(command) => ({
                    onClick: () => {
                      startTransition(() => setActiveCommandId(command.id));
                      setDetailOpen(true);
                    }
                  })}
                  rowClassName={(command) => (command.id === activeCommand?.id ? "active-table-row" : "")}
                />
              </Card>
            </div>
          </div>
        ) : (
          <div className={workspaceClassName}>
            <Card
              className={`panel-card tree-card${treeCollapsed ? " tree-card--collapsed" : ""}`}
              title={treeCollapsed ? "\u76ee\u5f55" : "\u5206\u7c7b\u5bfc\u822a"}
              extra={
                <Button
                  type="text"
                  className="tree-toggle-button"
                  icon={treeCollapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
                  onClick={() => setTreeCollapsed((value) => !value)}
                />
              }
            >
              {treeCollapsed ? (
                <div className="tree-collapsed-state">
                  <Text type="secondary">{`\u5171 ${snapshot.categories.length} \u4e2a\u5206\u7c7b`}</Text>
                  <Button type="primary" ghost onClick={() => setTreeCollapsed(false)}>
                    {"\u5c55\u5f00\u76ee\u5f55"}
                  </Button>
                  <Tag>{selectedCategory ? selectedCategory.name : "\u5168\u90e8"}</Tag>
                </div>
              ) : (
                <div className="tree-panel-body">
                  <div className="tree-toolbar">
                    <div>
                      <Text className="tree-toolbar-label">{"\u5f53\u524d\u5206\u7c7b"}</Text>
                      <div className="tree-toolbar-value" title={currentScopeLabel}>
                        {currentScopeLabel}
                      </div>
                    </div>
                    <div className="tree-toolbar-actions">
                      <Tag className="scope-count-tag">{`${currentScopeCount} \u6761`}</Tag>
                      {selectedCategoryPath ? (
                        <Button
                          type="text"
                          onClick={() => {
                            startTransition(() => setSelectedCategoryPath(null));
                            setExpandedKeys([]);
                          }}
                        >
                          {"\u67e5\u770b\u5168\u90e8"}
                        </Button>
                      ) : null}
                    </div>
                  </div>

                  <div className="tree-scroll-shell">
                    <Tree
                      blockNode
                      treeData={treeData}
                      selectedKeys={selectedCategoryPath ? [selectedCategoryPath] : []}
                      expandedKeys={expandedKeys}
                      onExpand={(keys) => setExpandedKeys(keys as string[])}
                      onSelect={(keys) => {
                        const nextPath = String(keys[0] ?? "");
                        const nextExpandedKeys = nextPath
                          ? Array.from(new Set([...expandedKeys, ...getAncestorPaths(nextPath)]))
                          : [];
                        setExpandedKeys(nextExpandedKeys);
                        startTransition(() => setSelectedCategoryPath(nextPath || null));
                      }}
                    />
                  </div>
                </div>
              )}
            </Card>

            <div ref={commandTableRef}>
              <Card className="panel-card table-card" title={"\u6307\u4ee4\u5217\u8868"} extra={<Text type="secondary">{`${visibleCommands.length} \u6761\u5339\u914d`}</Text>}>
                <div className="table-panel-summary">
                  <div>
                    <Text className="table-summary-label">{"\u5f53\u524d\u8303\u56f4"}</Text>
                    <div className="table-summary-value" title={currentScopeLabel}>
                      {currentScopeLabel}
                    </div>
                  </div>
                  <div className="table-summary-side">
                    <Tag className="scope-candidate-tag">{`${currentScopeCount} \u6761\u5019\u9009`}</Tag>
                    {activeCommand ? <Text type="secondary">{"\u65b9\u5411\u952e\u53ef\u5207\u6362\u9009\u4e2d\u9879"}</Text> : null}
                  </div>
                </div>

                <Table
                  rowKey="id"
                  tableLayout="fixed"
                  columns={columns}
                  dataSource={visibleCommands}
                  pagination={{
                    current: commandPage,
                    pageSize: MAIN_PAGE_SIZE,
                    onChange: (page) => setCommandPage(page),
                    showSizeChanger: false
                  }}
                  onRow={(command) => ({
                    onClick: () => {
                      startTransition(() => setActiveCommandId(command.id));
                      setDetailOpen(true);
                    }
                  })}
                  rowClassName={(command) => (command.id === activeCommand?.id ? "active-table-row" : "")}
                />
              </Card>
            </div>
          </div>
        )}
      </Content>

      <Drawer
        className="detail-drawer"
        title={activeCommand?.name ?? "\u6307\u4ee4\u8be6\u60c5"}
        placement="right"
        width={880}
        open={detailOpen && Boolean(activeCommand)}
        onClose={() => setDetailOpen(false)}
        extra={latestLog ? <Text type="secondary">{`\u6700\u8fd1\u5bfc\u5165\uff1a${latestLog.fileName.split("\\").pop()}`}</Text> : null}
      >
        {activeCommand ? (
          <CommandDetail
            command={activeCommand}
            favorite={favoriteIds.has(activeCommand.id)}
            searchKeyword={deferredSearchText}
            onToggleFavorite={handleToggleFavorite}
            onEditCustom={() => openCustomModal(activeCommand.id)}
            onDeleteCustom={handleDeleteCustomCommand}
          />
        ) : (
          <Empty description={"\u8bf7\u9009\u62e9\u6307\u4ee4"} />
        )}
      </Drawer>

      <CustomCommandModal
        open={customModalOpen}
        command={editingCommand}
        onCancel={closeCustomModal}
        loading={saving}
        onSubmit={handleSubmitCustomCommand}
      />
    </Layout>
  );
}

function CommandDetail({
  command,
  favorite,
  searchKeyword,
  onToggleFavorite,
  onEditCustom,
  onDeleteCustom
}: {
  command: CommandRecord;
  favorite: boolean;
  searchKeyword: string;
  onToggleFavorite: (commandId: number) => Promise<void>;
  onEditCustom: () => void;
  onDeleteCustom: (commandId: number) => Promise<void>;
}) {
  const summaryText = cleanDisplayText(command.description || command.contentText.slice(0, 220));
  const syntaxText = resolveDisplaySyntax(command);
  const exampleText = cleanDisplayText(command.exampleCode);
  const notesText = cleanDisplayText(command.notes);
  const returnValueText = cleanDisplayText(command.returnValue);
  const categoryText = formatCategoryPath(command.categoryPath);
  const sourceLabel = command.isCustom ? "\u7528\u6237\u8865\u5145" : "\u5b98\u65b9\u5bfc\u5165";
  const highlightTerms = buildCommandHighlightTerms(command, searchKeyword);
  const markdownContent = cleanDisplayText(
    [command.description, returnValueText ? `\u8fd4\u56de\u503c\uff1a${returnValueText}` : "", notesText ? `\u6ce8\u610f\u4e8b\u9879\uff1a${notesText}` : ""]
      .filter(Boolean)
      .join("\n\n")
  );

  return (
    <div className="detail-shell">
      <div className="detail-head">
        <div className="detail-head-main">
          <Space wrap className="detail-chip-row">
            <span className="detail-chip detail-chip--type">{command.type}</span>
            <span className="detail-chip detail-chip--source">{sourceLabel}</span>
            {command.exampleAvailable ? <span className="detail-chip detail-chip--example">{"\u542b\u793a\u4f8b"}</span> : null}
          </Space>

          <div className="detail-path" title={command.categoryPath}>
            {categoryText}
          </div>
          <Paragraph className="detail-summary">{renderHighlightedText(summaryText, highlightTerms)}</Paragraph>

          {highlightTerms.length ? (
            <div className="detail-focus-strip">
              {highlightTerms.map((term) => (
                <span key={term} className="detail-focus-pill">
                  {term}
                </span>
              ))}
            </div>
          ) : null}
        </div>

        <Space className="detail-actions" wrap>
          <Button icon={favorite ? <StarFilled /> : <StarOutlined />} onClick={() => void onToggleFavorite(command.id)}>
            {favorite ? "\u5df2\u6536\u85cf" : "\u6536\u85cf"}
          </Button>
          {command.isCustom ? (
            <>
              <Button onClick={onEditCustom}>{"\u7f16\u8f91"}</Button>
              <Popconfirm title={"\u786e\u8ba4\u5220\u9664\u8fd9\u6761\u81ea\u5b9a\u4e49\u6307\u4ee4\uff1f"} onConfirm={() => onDeleteCustom(command.id)}>
                <Button danger>{"\u5220\u9664"}</Button>
              </Popconfirm>
            </>
          ) : null}
        </Space>
      </div>

      {syntaxText ? (
        <section className="detail-section">
          <Title level={5}>{"\u8bed\u6cd5"}</Title>
          <pre className="code-block">{renderCodeLikeCpp(syntaxText, highlightTerms)}</pre>
        </section>
      ) : null}

      {command.parameters.length ? (
        <section className="detail-section">
          <Title level={5}>{"\u53c2\u6570"}</Title>
          <div className="parameter-table">
            {command.parameters.map((parameter) => (
              <div key={`${parameter.name}-${parameter.type}`} className="parameter-table-row">
                <span>{renderHighlightedText(parameter.name, highlightTerms)}</span>
                <span>{renderHighlightedText(parameter.type, highlightTerms)}</span>
                <span>{renderHighlightedText(cleanDisplayText(parameter.description), highlightTerms)}</span>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {returnValueText ? (
        <section className="detail-section">
          <Title level={5}>{"\u8fd4\u56de\u503c"}</Title>
          <Paragraph className="detail-paragraph">{renderHighlightedText(returnValueText, highlightTerms)}</Paragraph>
        </section>
      ) : null}

      {exampleText ? (
        <section className="detail-section">
          <Title level={5}>{"\u793a\u4f8b"}</Title>
          <pre className="code-block">{renderCodeLikeCpp(exampleText, highlightTerms)}</pre>
        </section>
      ) : null}

      {notesText ? (
        <section className="detail-section">
          <Title level={5}>{"\u6ce8\u610f\u4e8b\u9879"}</Title>
          <Paragraph className="detail-paragraph">{renderHighlightedText(notesText, highlightTerms)}</Paragraph>
        </section>
      ) : null}

      {command.isCustom ? (
        <section className="detail-section markdown-card">
          <Title level={5}>{"\u5b8c\u6574\u63cf\u8ff0"}</Title>
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{markdownContent || summaryText}</ReactMarkdown>
        </section>
      ) : command.contentHtml ? (
        <section className="detail-section raw-html-card">
          <Title level={5}>{"\u539f\u59cb\u6587\u6863\u5185\u5bb9"}</Title>
          <div className="rendered-html" dangerouslySetInnerHTML={{ __html: command.contentHtml }} />
        </section>
      ) : (
        <Empty description={"\u6682\u65e0\u8be6\u7ec6\u5185\u5bb9"} />
      )}
    </div>
  );
}
