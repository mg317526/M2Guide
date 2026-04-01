import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import * as cheerio from "cheerio";
import iconv from "iconv-lite";
import type { ParsedCategory, ParsedCommand, ParsedDataset, ParameterItem } from "../shared/types";

interface TocNode {
  name: string;
  local: string;
  children: TocNode[];
}

function resolveSiblingByExtension(filePath: string, extension: string) {
  const directory = path.dirname(filePath);
  const targetName = `${path.basename(filePath, path.extname(filePath))}${extension}`.toLowerCase();
  const sibling = fs.readdirSync(directory).find((entry) => entry.toLowerCase() === targetName);
  return sibling ? path.join(directory, sibling) : "";
}

function resolveImportFile(filePath: string) {
  const extension = path.extname(filePath).toLowerCase();
  if (extension === ".chm") {
    return filePath;
  }

  if (extension !== ".chw") {
    throw new Error(`不支持的文件类型：${extension || "未知"}。请选择 .chm 或 .chw 文件。`);
  }

  const chmPath = resolveSiblingByExtension(filePath, ".chm");
  if (chmPath) {
    return chmPath;
  }

  throw new Error(
    "检测到你选择的是 .chw 文件。M2Guide 当前通过 Windows HTML Help 解包 .chm 内容；请提供同目录下同名的 .chm 文件后重试。"
  );
}

function sleep(ms: number) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function waitForFile(targetPath: string, timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (fs.existsSync(targetPath)) {
      return;
    }
    sleep(200);
  }
  throw new Error(`等待 CHM 解包超时：${targetPath}`);
}

function decodeBuffer(buffer: Buffer) {
  const header = buffer.toString("ascii", 0, Math.min(buffer.length, 4096));
  if (/charset\s*=\s*utf-8/i.test(header)) {
    return buffer.toString("utf8");
  }
  if (/charset\s*=\s*(gb2312|gbk|gb18030)/i.test(header)) {
    return iconv.decode(buffer, "gbk");
  }
  const utf8 = buffer.toString("utf8");
  return utf8.includes("\uFFFD") ? iconv.decode(buffer, "gbk") : utf8;
}

function normalizeWhitespace(input: string) {
  return input
    .replace(/\r/g, "")
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function extractTextWithLineBreaks(html: string) {
  const withBreaks = html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<\/div>/gi, "\n")
    .replace(/<\/tr>/gi, "\n")
    .replace(/<\/h[1-6]>/gi, "\n")
    .replace(/<\/li>/gi, "\n");

  return normalizeWhitespace(cheerio.load(`<div>${withBreaks}</div>`).text());
}

function findFirstHhc(rootDir: string) {
  const directFiles = fs.readdirSync(rootDir);
  const candidate = directFiles.find((entry) => entry.toLowerCase().endsWith(".hhc"));
  if (!candidate) {
    throw new Error("未找到 .hhc 目录文件，无法建立分类结构");
  }
  return path.join(rootDir, candidate);
}

function inferType(nodeName: string, categoryPath: string, text: string) {
  const haystack = `${nodeName} ${categoryPath} ${text}`.toLowerCase();
  if (nodeName.startsWith("@")) {
    return "GM命令";
  }
  if (haystack.includes("#act") || haystack.includes("#if") || haystack.includes("脚本")) {
    return "脚本";
  }
  if (haystack.includes("配置") || haystack.includes(".ini") || haystack.includes(".txt")) {
    return "配置";
  }
  if (haystack.includes("日志")) {
    return "日志";
  }
  if (haystack.includes("编号")) {
    return "索引";
  }
  return "文档";
}

function extractPotentialSyntax(text: string) {
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  const formatLine = lines.find((line) => /^格式[:：]/.test(line));
  if (formatLine) {
    return formatLine.replace(/^格式[:：]\s*/i, "").trim();
  }

  const syntaxLine = lines.find(
    (line) =>
      /^[#@A-Z][A-Za-z0-9_@.#$()[\]\-+\s=:<>/\\,]*$/.test(line) &&
      line.length <= 120
  );
  return syntaxLine ?? "";
}

function extractExample(text: string) {
  const lines = text.split("\n");
  const startIndex = lines.findIndex((line) => /#IF|#ACT|示例|例子|example/i.test(line));
  if (startIndex < 0) {
    return "";
  }
  return normalizeWhitespace(lines.slice(startIndex, Math.min(startIndex + 12, lines.length)).join("\n"));
}

function extractNotes(text: string) {
  const match = text.match(/注意[:：]?([\s\S]{0,180})/);
  return match ? normalizeWhitespace(match[0]) : "";
}

function extractParameters(text: string): ParameterItem[] {
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  const parameters: ParameterItem[] = [];

  for (const line of lines) {
    const match = line.match(
      /^([A-Za-z_][\w-]{0,40})\s+((?:int|string|bool|number|text|变量|数字|字符串).{0,20})\s+(.{1,120})$/i
    );
    if (!match) {
      continue;
    }

    parameters.push({
      name: match[1],
      type: match[2],
      description: match[3]
    });

    if (parameters.length >= 8) {
      break;
    }
  }

  return parameters;
}

function rewriteAssetUrls(
  $: cheerio.CheerioAPI,
  extractionRoot: string,
  currentLocal: string
) {
  const currentDir = path.dirname(path.join(extractionRoot, currentLocal));
  $("script").remove();
  $("meta").remove();
  $("link").remove();

  $("img[src], a[href], source[src]").each((_, element) => {
    const attribute = element.tagName === "a" ? "href" : "src";
    const value = $(element).attr(attribute);
    if (!value || /^(https?:|mailto:|javascript:|#)/i.test(value)) {
      return;
    }

    const absolutePath = path.resolve(currentDir, value.replace(/\//g, path.sep));
    if (!fs.existsSync(absolutePath)) {
      return;
    }

    $(element).attr(attribute, pathToFileURL(absolutePath).toString());
    if (element.tagName === "a") {
      $(element).attr("target", "_blank");
      $(element).attr("rel", "noreferrer");
    }
  });
}

function parseHtmlCommand(
  extractionRoot: string,
  nodeName: string,
  categoryPath: string,
  local: string
): ParsedCommand | null {
  const absoluteFile = path.join(extractionRoot, local);
  if (!fs.existsSync(absoluteFile)) {
    return null;
  }

  const raw = fs.readFileSync(absoluteFile);
  const html = decodeBuffer(raw);
  const $ = cheerio.load(html);
  const body = $("body").first();

  rewriteAssetUrls($, extractionRoot, local);

  const bodyHtml = normalizeWhitespace(body.html() ?? "");
  const bodyText = extractTextWithLineBreaks(body.html() ?? "");

  return {
    name: $("title").first().text().trim() || nodeName,
    categoryPath,
    type: inferType(nodeName, categoryPath, bodyText),
    syntax: extractPotentialSyntax(bodyText),
    description: bodyText.slice(0, 220),
    parameters: extractParameters(bodyText),
    returnValue: "",
    exampleCode: extractExample(bodyText),
    notes: extractNotes(bodyText),
    contentHtml: bodyHtml,
    contentText: bodyText,
    sourceFile: path.basename(local),
    sourceLocal: local.replace(/\\/g, "/"),
    exampleAvailable: /#IF|#ACT|示例|例子|example/i.test(bodyText)
  };
}

function parseTocNodes(hhcContent: string) {
  const $ = cheerio.load(hhcContent);

  const readLi = (element: any): TocNode | null => {
    const li = $(element);
    const object = li.children("object").first();
    if (!object.length) {
      return null;
    }

    const name =
      object.find('param[name="Name"]').attr("value")?.trim() ||
      object.find('param[name="name"]').attr("value")?.trim() ||
      "";
    const local =
      object.find('param[name="Local"]').attr("value")?.trim() ||
      object.find('param[name="local"]').attr("value")?.trim() ||
      "";
    const children: TocNode[] = [];

    li.children("ul")
      .children("li")
      .each((_, child) => {
        const childNode = readLi(child);
        if (childNode) {
          children.push(childNode);
        }
      });

    if (!name) {
      return null;
    }

    return { name, local, children };
  };

  const nodes: TocNode[] = [];
  $("body > ul > li").each((_, element) => {
    const node = readLi(element);
    if (node) {
      nodes.push(node);
    }
  });

  return nodes;
}

function flattenNodes(extractionRoot: string, nodes: TocNode[]) {
  const categories: ParsedCategory[] = [];
  const commands: ParsedCommand[] = [];

  const walk = (node: TocNode, parentPath: string | null, sortOrder: number) => {
    const currentPath = `${parentPath ?? ""}/${node.name}`.replace(/\/+/g, "/");
    categories.push({
      name: node.name,
      path: currentPath,
      parentPath,
      sortOrder
    });

    if (node.local) {
      const command = parseHtmlCommand(extractionRoot, node.name, currentPath, node.local);
      if (command) {
        commands.push(command);
      }
    }

    node.children.forEach((child, childIndex) => walk(child, currentPath, childIndex));
  };

  nodes.forEach((node, index) => walk(node, null, index));
  return { categories, commands };
}

function prepareExtractionDir(chmPath: string) {
  const safeName = path
    .basename(chmPath, path.extname(chmPath))
    .replace(/[^\w\u4e00-\u9fa5-]+/g, "_");
  const extractionRoot = path.join(os.tmpdir(), "m2guide-extracted", `${safeName}-${Date.now()}`);

  fs.rmSync(extractionRoot, { recursive: true, force: true });
  fs.mkdirSync(extractionRoot, { recursive: true });

  try {
    execFileSync("C:\\Windows\\hh.exe", ["-decompile", extractionRoot, chmPath], {
      windowsHide: true,
      stdio: "ignore"
    });
  } catch (error) {
    const message =
      error instanceof Error && /EPIPE|broken pipe/i.test(error.message)
        ? "Windows HTML Help 解包失败。请确认导入的是可正常打开的 .chm 文件，而不是单独的 .chw 索引文件。"
        : `Windows HTML Help 解包失败：${error instanceof Error ? error.message : "未知错误"}`;
    throw new Error(message);
  }

  waitForFile(findFirstHhc(extractionRoot));
  return extractionRoot;
}

export function parseChmFile(chmPath: string): ParsedDataset {
  if (!fs.existsSync(chmPath)) {
    throw new Error(`找不到文件：${chmPath}`);
  }

  const resolvedImportFile = resolveImportFile(chmPath);
  const extractionRoot = prepareExtractionDir(resolvedImportFile);
  const hhcPath = findFirstHhc(extractionRoot);
  const hhcContent = decodeBuffer(fs.readFileSync(hhcPath));
  const nodes = parseTocNodes(hhcContent);

  if (!nodes.length) {
    throw new Error("未能从 .hhc 中解析出目录节点");
  }

  return flattenNodes(extractionRoot, nodes);
}



