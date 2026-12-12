import { evidenceLink, isEvidencePath } from "./evidence.mjs";

// A small, text-only Markdown reader: report HTML is never executed.
function inline(parent, text, file) {
  const tokens = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/g;
  let offset = 0;
  for (const match of text.matchAll(tokens)) {
    parent.append(document.createTextNode(text.slice(offset, match.index)));
    const token = match[0];
    let node;
    if (token.startsWith("`")) {
      node = document.createElement("code");
      node.textContent = token.slice(1, -1);
    } else if (token.startsWith("**")) {
      node = document.createElement("strong");
      node.textContent = token.slice(2, -2);
    } else {
      const [, label, target] = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      let href;
      try {
        href = evidenceLink(target, file);
      } catch {
        href = null;
      }
      node = document.createElement(href ? "a" : "span");
      if (href) node.href = href;
      node.textContent = label.replace(/^`|`$/g, "");
    }
    parent.append(node);
    offset = match.index + token.length;
  }
  parent.append(document.createTextNode(text.slice(offset)));
}

function render(text, file) {
  const fragment = document.createDocumentFragment();
  const lines = text.split("\n");
  const add = (tag, value, parent = fragment) => {
    const element = document.createElement(tag);
    inline(element, value, file);
    parent.append(element);
    return element;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    if (line.startsWith("```")) {
      const pre = document.createElement("pre");
      const code = document.createElement("code");
      const content = [];
      while (++i < lines.length && !lines[i].startsWith("```"))
        content.push(lines[i]);
      code.textContent = content.join("\n");
      pre.append(code);
      fragment.append(pre);
      continue;
    }
    const heading = line.match(/^(#{1,6})\s+(.+)/);
    if (heading) {
      const node = add(`h${heading[1].length}`, heading[2]);
      node.id = heading[2]
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s-]/gu, "")
        .replace(/\s+/g, "-");
      if (heading[1].length === 1)
        document.title = `${heading[2]} · TravelNest`;
      continue;
    }
    if (line.startsWith("|") && /^\|[\s:|-]+\|\s*$/.test(lines[i + 1] ?? "")) {
      const wrap = document.createElement("div");
      wrap.className = "table-wrap";
      const table = document.createElement("table");
      const row = (value, tag, parent) => {
        const tr = document.createElement("tr");
        for (const cell of value
          .trim()
          .replace(/^\||\|$/g, "")
          .split("|"))
          add(tag, cell.trim(), tr);
        parent.append(tr);
      };
      const head = document.createElement("thead");
      row(line, "th", head);
      table.append(head);
      i++;
      const body = document.createElement("tbody");
      while (lines[i + 1]?.startsWith("|")) row(lines[++i], "td", body);
      table.append(body);
      wrap.append(table);
      fragment.append(wrap);
      continue;
    }
    if (/^[-*]\s|^\d+\.\s/.test(line)) {
      const ordered = /^\d/.test(line);
      const list = document.createElement(ordered ? "ol" : "ul");
      const pattern = ordered ? /^\d+\.\s/ : /^[-*]\s/;
      do {
        const content = [lines[i].replace(pattern, "")];
        while (/^\s{2,}\S/.test(lines[i + 1] ?? ""))
          content.push(lines[++i].trim());
        add("li", content.join(" "), list);
      } while (pattern.test(lines[i + 1] ?? "") && ++i);
      fragment.append(list);
      continue;
    }
    const paragraph = [line];
    while (
      lines[i + 1]?.trim() &&
      !/^(#|\||```|[-*]\s|\d+\.\s)/.test(lines[i + 1])
    )
      paragraph.push(lines[++i]);
    add("p", paragraph.join(" "));
  }
  document.querySelector("#report").replaceChildren(fragment);
}

async function load() {
  const file = new URLSearchParams(location.search).get("path") ?? "";
  try {
    if (!isEvidencePath(file))
      throw new Error("This document is not in the published evidence set.");
    const response = await fetch(`./evidence/${file}`);
    if (!response.ok)
      throw new Error(`Report unavailable (HTTP ${response.status}).`);
    document.querySelector("#report-source").textContent =
      `Source: ${file}. Curated reports cite run IDs; raw run artifacts are not published here.`;
    render(await response.text(), file);
    if (location.hash)
      document
        .getElementById(decodeURIComponent(location.hash.slice(1)))
        ?.scrollIntoView();
  } catch (error) {
    document.querySelector("#report").textContent = error.message;
  }
}
load();
