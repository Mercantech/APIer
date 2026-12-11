(() => {
  const selector = "[data-code-language]";
  const aliases = { js: "javascript", cs: "csharp", csharp: "csharp", sh: "bash", shell: "bash", curl: "bash", py: "python", uri: "url" };
  const keywords = {
    bash: "curl wget http jq echo export get post put delete patch",
    javascript: "async await const let var function new return if else throw import from null true false fetch",
    csharp: "using await var new return if else throw public private async record class string int bool null true false",
    python: "import from as def await async return if else raise None True False print",
    go: "package import func defer return if else var const type struct nil true false"
  };
  const wordSets = Object.fromEntries(Object.entries(keywords).map(([key, words]) => [key, new Set(words.split(" "))]));
  const maxColoredTokens = 4000;
  const maxPrettyLength = 200000;
  const jsonTokens = /"(?:\\.|[^"\\])*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null|[{}\[\]:,]/g;

  function jsonType(token, isProperty) {
    if (token.startsWith('"')) return isProperty ? "property" : "string";
    if (/^[{}\[\]:,]$/.test(token)) return "punctuation";
    return /^(true|false|null)$/.test(token) ? "literal" : "number";
  }

  function jsonParts(source) {
    if (source.length > maxPrettyLength) return null;
    try { JSON.parse(source); } catch { return null; }
    // Keep the original literals, including long integers, duplicate keys and escapes.
    const tokens = source.match(jsonTokens) || [];
    const chunks = [];
    let depth = 0;
    const newline = () => chunks.push(["\n" + "  ".repeat(depth)]);
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];
      const next = tokens[i + 1];
      if (token === "{" || token === "[") {
        chunks.push([token, "punctuation"]);
        if (next === (token === "{" ? "}" : "]")) {
          chunks.push([next, "punctuation"]);
          i++;
        } else {
          depth++;
          if (depth > 64) return null;
          newline();
        }
      } else if (token === "}" || token === "]") {
        depth--;
        newline();
        chunks.push([token, "punctuation"]);
      } else if (token === "," || token === ":") {
        chunks.push([token, "punctuation"]);
        if (token === ",") newline();
        else chunks.push([" "]);
      } else {
        chunks.push([token, jsonType(token, next === ":")]);
      }
    }
    return chunks;
  }

  function formatJson(source) {
    const parts = jsonParts(source);
    return parts ? parts.map(([token]) => token).join("") : source;
  }

  function jsonFragmentParts(source) {
    const parts = [];
    let cursor = 0;
    for (const match of source.matchAll(jsonTokens)) {
      if (match.index > cursor) parts.push([source.slice(cursor, match.index)]);
      const token = match[0];
      cursor = match.index + token.length;
      parts.push([token, jsonType(token, /^\s*:/.test(source.slice(cursor)))]);
    }
    parts.push([source.slice(cursor)]);
    return parts;
  }

  function addUrl(parts, source) {
    const [path, ...query] = source.split(/(\?|&|=|#)/);
    parts.push([path, "path"]);
    let type = "path";
    for (const token of query) {
      if (token === "#") type = "path";
      else if (token === "?" || token === "&") type = "property";
      else if (token === "=") type = "string";
      if (token) parts.push([token, /^(?:\?|&|=|#)$/.test(token) ? "punctuation" : type]);
    }
    return parts;
  }

  function httpParts(source) {
    const parts = [];
    let cursor = 0;
    for (const match of source.matchAll(/^(GET|HEAD|POST|DELETE|PUT|PATCH|OPTIONS)([ \t]+)|https?:\/\/[^\s'"]+|(?:\/[^\s'"]+)/gm)) {
      if (match.index > cursor) parts.push([source.slice(cursor, match.index)]);
      if (match[1]) parts.push([match[1], "keyword"], [match[2]]);
      else addUrl(parts, match[0]);
      cursor = match.index + match[0].length;
    }
    parts.push([source.slice(cursor)]);
    return parts;
  }

  function snippetParts(source, language) {
    if (!wordSets[language] || source.length > maxPrettyLength) return null;
    const parts = [];
    const comments = language === "bash" || language === "python" ? "#[^\\n]*" : "\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/";
    const pattern = new RegExp(
      `(?:${comments})|"(?:\\\\.|[^"\\\\])*"|'(?:\\\\.|[^'\\\\])*'|` + "`(?:\\\\.|[^`\\\\])*`" +
      "|--?[a-zA-Z][\\w-]*|\\$[a-zA-Z_]\\w*|\\b[0-9]+(?:\\.[0-9]+)?\\b|[a-zA-Z_]\\w*|[{}\\[\\]():;,]", "g"
    );
    let cursor = 0;
    for (const match of source.matchAll(pattern)) {
      if (match.index > cursor) parts.push([source.slice(cursor, match.index)]);
      const value = match[0];
      if (/^(?:#|\/\/|\/\*)/.test(value)) parts.push([value, "comment"]);
      else if (/^["'`]/.test(value)) {
        if (/^["'](?:https?:\/\/|\/api\/|\/go\/)/i.test(value)) {
          parts.push([value[0], "string"]);
          addUrl(parts, value.slice(1, -1));
          parts.push([value.at(-1), "string"]);
        } else parts.push([value, "string"]);
      } else if (wordSets[language].has(value)) parts.push([value, "keyword"]);
      else if (/^[-$]/.test(value)) parts.push([value, "property"]);
      else if (/^\d/.test(value)) parts.push([value, "number"]);
      else if (/^[A-Z]/.test(value) && language !== "bash") parts.push([value, "path"]);
      else parts.push([value]);
      cursor = match.index + value.length;
    }
    parts.push([source.slice(cursor)]);
    return parts;
  }

  function render(element, value, language = "json", tokenLimit = maxColoredTokens) {
    const name = language.toLowerCase();
    const type = aliases[name] || name;
    const isBlock = element.tagName === "PRE";
    const doc = element.ownerDocument;
    const code = isBlock ? element.querySelector(":scope > code") || doc.createElement("code") : element;
    const block = isBlock ? element : code.closest("pre");
    const source = typeof value === "string" ? value : type === "json" ? JSON.stringify(value) ?? "" : String(value ?? "");
    let parts;
    if (type === "json") parts = jsonParts(source);
    else if (type === "json-fragment") parts = jsonFragmentParts(source);
    else if (type === "http") parts = httpParts(source);
    else if (type === "url") parts = addUrl([], source);
    else parts = snippetParts(source, type);

    if (!parts) {
      code.textContent = source;
    } else if (parts.length > tokenLimit) {
      code.textContent = parts.map(([token]) => token).join("");
    } else {
      const fragment = doc.createDocumentFragment();
      for (const [token, category] of parts) {
        if (!category) fragment.append(token);
        else {
          const span = doc.createElement("span");
          span.className = "apier-code-" + category;
          span.textContent = token;
          fragment.append(span);
        }
      }
      code.replaceChildren(fragment);
    }
    code.classList.add("apier-code");
    if (isBlock) element.replaceChildren(code);
    if (block) {
      block.classList.add("apier-code-block");
      if (!block.hasAttribute("tabindex")) block.tabIndex = 0;
    }
  }

  function enhance(root = document) {
    const nodes = [...root.querySelectorAll(selector)];
    if (root.matches?.(selector)) nodes.unshift(root);
    for (const element of nodes) {
      if (element.matches("pre, code")) render(element, element.textContent, element.dataset.codeLanguage);
    }
  }

  window.ApierCode = { render, enhance, formatJson };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => enhance(), { once: true });
  else enhance();
})();
