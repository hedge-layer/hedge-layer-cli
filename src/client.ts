import { loadConfig, DEFAULT_API_URL } from "./config.js";
import type { GlobalOptions, ToolCatalog, ToolResult } from "./types.js";

export function validateTransport(value: string): URL {
  const url = new URL(value);
  const loopback = url.hostname === "localhost" || url.hostname === "[::1]"
    || /^127\.\d+\.\d+\.\d+$/.test(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
    throw new Error("API URL must use HTTPS (HTTP is allowed for loopback development servers).");
  }
  if (url.username || url.password) throw new Error("URLs must not include credentials.");
  return url;
}

export function validateApiUrl(value: string): string {
  const url = validateTransport(value);
  if (url.pathname !== "/" || url.search || url.hash) {
    throw new Error("API URL must be an origin, for example https://hedgelayer.ai.");
  }
  return url.origin;
}

export function resolveApiUrl(options: GlobalOptions, config = loadConfig()): string {
  return validateApiUrl(options.apiUrl ?? process.env.HL_API_URL ?? config.api_url ?? DEFAULT_API_URL);
}

export class ApiClient {
  readonly apiUrl: string;
  private readonly token: string | null;
  private readonly verbose: boolean;
  private readonly authHint: string;

  constructor(opts: GlobalOptions = {}) {
    const config = loadConfig();
    this.apiUrl = resolveApiUrl(opts, config);
    const suppliedToken = opts.token ?? process.env.HL_TOKEN;
    // A URL override alone must not re-target an existing login.
    if (suppliedToken === undefined && config.token && this.apiUrl !== validateApiUrl(config.api_url)) {
      throw new Error("Saved login belongs to a different API origin. Run hl auth login for this origin or supply HL_TOKEN.");
    }
    this.token = (suppliedToken ?? config.token)?.trim() || null;
    this.authHint = opts.token !== undefined ? "Use a current personal token"
      : process.env.HL_TOKEN !== undefined ? "Update HL_TOKEN with a current personal token"
      : "Run hl auth login with a current personal token";
    this.verbose = opts.verbose ?? false;
  }

  async listTools(): Promise<ToolCatalog> {
    const result = await this.request<ToolCatalog>("GET", "/api/v1/tools");
    if (!Array.isArray(result?.tools)) throw new Error("API returned an invalid tool catalog.");
    return result;
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<ToolResult> {
    if (!/^[a-zA-Z0-9_-]+$/.test(name)) {
      throw new Error("Tool names may contain only letters, numbers, underscores, and hyphens.");
    }
    const result = await this.request<ToolResult>("POST", `/api/v1/tools/${name}`, { arguments: args })
      .catch((error: unknown) => {
        // The HTTP gateway also returns MCP error results with provider 5xx statuses.
        if (error instanceof ApiError && error.toolResult) return error.toolResult;
        throw error;
      });
    if (!Array.isArray(result?.content) || (result.isError !== undefined && typeof result.isError !== "boolean")) {
      throw new Error("API returned an invalid tool result.");
    }
    return result;
  }

  protected async send(method: "GET" | "POST" | "DELETE", path: string, body?: unknown): Promise<Response> {
    if (!this.token) throw new Error("No API token configured. Run hl auth login or set HL_TOKEN.");
    // Fetch can include an invalid header value in its exception text.
    if (/[^\x21-\x7e]/.test(this.token) || this.token.startsWith("hlo_")) {
      throw new Error("Paste only the personal API token, without a Bearer prefix. OAuth tokens work only on /mcp.");
    }
    const headers: Record<string, string> = {
      Accept: "application/json, text/plain",
      Authorization: `Bearer ${this.token}`,
    };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const url = `${this.apiUrl}${path}`;
    if (this.verbose) process.stderr.write(`${method} ${url.split("?")[0]}\n`);

    // Send each request once, including uploads and tool calls.
    const response = await fetch(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(65_000),
    });
    if (this.verbose) process.stderr.write(`HTTP ${response.status}\n`);
    if (!response.ok) {
      if (response.status === 401) {
        await response.body?.cancel();
        throw new ApiError(401, `Unauthorized. ${this.authHint} from ${this.apiUrl}/account/tokens.`);
      }
      throw ApiError.fromBody(response.status, await response.text(), this.token);
    }
    return response;
  }

  protected async request<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
    const response = await this.send(method, path, body);
    const text = await response.text();
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new Error(`API returned invalid JSON (HTTP ${response.status}).`);
    }
  }
}

export class ApiError extends Error {
  constructor(readonly status: number, message: string, readonly toolResult?: ToolResult) {
    super(`API error ${status}: ${message}`);
    this.name = "ApiError";
  }

  static fromBody(status: number, body: string, token: string): ApiError {
    let message = "Request failed";
    let toolResult: ToolResult | undefined;
    try {
      const parsed = JSON.parse(body, (_key, value) =>
        typeof value === "string" ? value.replaceAll(token, "[redacted]") : value,
      );
      if (status >= 500 && parsed?.isError === true && Array.isArray(parsed.content)) {
        toolResult = parsed;
        message = "Tool service error";
      } else if (typeof parsed?.error === "string") message = parsed.error;
      else if (typeof parsed?.error?.message === "string") message = parsed.error.message;
      else if (typeof parsed?.message === "string") message = parsed.message;
    } catch {
      // Raw upstream responses may contain request data. Only report known fields.
    }
    return new ApiError(status, message, toolResult);
  }
}
