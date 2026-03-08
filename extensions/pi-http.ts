/**
 * pi-http — quick API testing from the terminal.
 * /http GET https://api.github.com/users/arosstale
 * /http POST localhost:3000/api -d '{"name":"test"}' -H 'Content-Type: application/json'
 * /http PUT api.com/items/1 -d '{"updated":true}'
 * /http DELETE api.com/items/1
 */
import type { ExtensionAPI } from "@mariozechner/pi-coding-agent";
import { Type } from "@sinclair/typebox";

const RST = "\x1b[0m";
const BOLD = "\x1b[1m";
const DIM = "\x1b[2m";
const GREEN = "\x1b[32m";
const RED = "\x1b[31m";
const YELLOW = "\x1b[33m";
const CYAN = "\x1b[36m";
const MAGENTA = "\x1b[35m";

function statusColor(code: number): string {
  if (code < 300) return GREEN;
  if (code < 400) return YELLOW;
  return RED;
}

function formatJson(json: string): string {
  try {
    const parsed = JSON.parse(json);
    return JSON.stringify(parsed, null, 2)
      .replace(/"([^"]+)":/g, `${CYAN}"$1"${RST}:`)
      .replace(/: "([^"]*?)"/g, `: ${GREEN}"$1"${RST}`)
      .replace(/: (\d+\.?\d*)/g, `: ${YELLOW}$1${RST}`)
      .replace(/: (true|false)/g, `: ${MAGENTA}$1${RST}`)
      .replace(/: (null)/g, `: ${DIM}$1${RST}`);
  } catch { return json; }
}

function parseArgs(raw: string): { method: string; url: string; headers: Record<string, string>; body?: string } {
  const tokens: string[] = [];
  let i = 0;
  while (i < raw.length) {
    while (i < raw.length && raw[i] === " ") i++;
    if (i >= raw.length) break;
    if (raw[i] === "'" || raw[i] === '"') {
      const q = raw[i]; i++;
      let tok = "";
      while (i < raw.length && raw[i] !== q) { tok += raw[i]; i++; }
      i++; // skip closing quote
      tokens.push(tok);
    } else {
      let tok = "";
      while (i < raw.length && raw[i] !== " ") { tok += raw[i]; i++; }
      tokens.push(tok);
    }
  }

  const method = (tokens[0] || "GET").toUpperCase();
  let url = tokens[1] || "";
  const headers: Record<string, string> = {};
  let body: string | undefined;

  for (let t = 2; t < tokens.length; t++) {
    if ((tokens[t] === "-H" || tokens[t] === "--header") && tokens[t + 1]) {
      const hdr = tokens[++t];
      const colonIdx = hdr.indexOf(":");
      if (colonIdx > 0) headers[hdr.slice(0, colonIdx).trim()] = hdr.slice(colonIdx + 1).trim();
    } else if ((tokens[t] === "-d" || tokens[t] === "--data" || tokens[t] === "-b" || tokens[t] === "--body") && tokens[t + 1]) {
      body = tokens[++t];
    } else if (tokens[t] === "-j" || tokens[t] === "--json") {
      headers["Content-Type"] = "application/json";
    }
  }

  // Auto-add https:// if missing
  if (url && !url.match(/^https?:\/\//)) url = "https://" + url;
  // Auto-set content-type for JSON body
  if (body && !headers["Content-Type"]) {
    try { JSON.parse(body); headers["Content-Type"] = "application/json"; } catch {}
  }

  return { method, url, headers, body };
}

export default function piHttp(pi: ExtensionAPI) {
  pi.registerCommand("http", {
    description: "Quick HTTP requests. /http GET url | /http POST url -d '{...}' -H 'Header: val'",
    handler: async (args, ctx) => {
      const { method, url, headers, body } = parseArgs(args.trim());
      if (!url) { ctx.ui.notify("Usage: /http METHOD url [-d body] [-H 'Header: val'] [-j]", "info"); return; }

      ctx.ui.notify(`${DIM}${method} ${url}...${RST}`, "info");
      const start = Date.now();

      try {
        const opts: RequestInit = { method, headers };
        if (body && method !== "GET" && method !== "HEAD") opts.body = body;

        const res = await fetch(url, opts);
        const elapsed = Date.now() - start;
        const contentType = res.headers.get("content-type") || "";
        const text = await res.text();
        const sc = statusColor(res.status);

        let output = `${sc}${BOLD}${res.status} ${res.statusText}${RST} ${DIM}(${elapsed}ms)${RST}\n`;
        output += `${DIM}${method} ${url}${RST}\n\n`;

        // Response headers (key ones)
        const showHeaders = ["content-type", "content-length", "server", "x-ratelimit-remaining", "location", "set-cookie"];
        for (const [k, v] of res.headers.entries()) {
          if (showHeaders.some(h => k.toLowerCase().startsWith(h))) {
            output += `${DIM}${k}: ${v}${RST}\n`;
          }
        }
        output += "\n";

        // Body
        if (contentType.includes("json")) {
          output += formatJson(text);
        } else if (text.length > 2000) {
          output += text.slice(0, 2000) + `\n${DIM}... (${text.length} bytes total)${RST}`;
        } else {
          output += text;
        }

        ctx.ui.notify(output, "info");
      } catch (e: any) {
        const elapsed = Date.now() - start;
        ctx.ui.notify(`${RED}${BOLD}ERROR${RST} ${DIM}(${elapsed}ms)${RST}\n${e.message}`, "error");
      }
    },
  });

  // Also register as an LLM tool
  pi.registerTool({ name: "http_request",
    description: "Make an HTTP request and return the response",
    parameters: Type.Object({
      method: Type.String({ description: "HTTP method: GET, POST, PUT, DELETE, PATCH" }),
      url: Type.String({ description: "URL to request" }),
      headers: Type.Optional(Type.Record(Type.String(), Type.String(), { description: "Request headers" })),
      body: Type.Optional(Type.String({ description: "Request body (JSON string)" })),
    }),
    execute: async (params) => {
      const url = params.url.match(/^https?:\/\//) ? params.url : "https://" + params.url;
      const opts: RequestInit = { method: params.method, headers: params.headers };
      if (params.body && params.method !== "GET") opts.body = params.body;

      const start = Date.now();
      const res = await fetch(url, opts);
      const text = await res.text();
      const elapsed = Date.now() - start;

      let parsed: any = text;
      try { parsed = JSON.parse(text); } catch {}

      return {
        status: res.status,
        statusText: res.statusText,
        elapsed: `${elapsed}ms`,
        headers: Object.fromEntries(res.headers.entries()),
        body: typeof parsed === "object" ? parsed : text.slice(0, 5000),
      };
    },
  });
}
