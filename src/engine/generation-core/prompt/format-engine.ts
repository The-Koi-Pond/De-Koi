import type { WrapFormat } from "../../contracts/types/prompt";
import { nameToXmlTag } from "../../shared/text/xml-wrapper";

function indentXmlBody(text: string): string {
  return text
    .split("\n")
    .map((line) => (line.length > 0 ? `    ${line}` : ""))
    .join("\n");
}

function wrapXml(trimmed: string, name: string): string {
  const tag = nameToXmlTag(name);
  if (!tag) return trimmed;
  return `<${tag}>\n${indentXmlBody(trimmed)}\n</${tag}>`;
}

export function wrapContent(content: string, sectionName: string, format: WrapFormat, depth = 0): string {
  const trimmed = content.trim();
  if (!trimmed) return "";

  if (format === "none") {
    return trimmed;
  }

  if (format === "xml") {
    return wrapXml(trimmed, sectionName);
  }

  const heading = sectionName.trim();
  if (!heading) return trimmed;
  const level = Math.min(Math.max(0, Math.floor(depth)) + 2, 6);
  return `${"#".repeat(level)} ${heading}\n${trimmed}`;
}

export function wrapGroup(childrenContent: string, groupName: string, format: WrapFormat): string {
  const trimmed = childrenContent.trim();
  if (!trimmed) return "";

  if (format === "none") {
    return trimmed;
  }

  if (format === "xml") {
    return wrapXml(trimmed, groupName);
  }

  const heading = groupName.trim();
  if (!heading) return trimmed;
  return `# ${heading}\n${trimmed}`;
}
