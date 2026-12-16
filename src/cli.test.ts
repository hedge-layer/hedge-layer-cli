import { execFile, spawn } from "node:child_process";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { mkdtemp, readFile, rm, truncate, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

interface RecordedRequest { method?: string; url?: string; authorization?: string; body: string }
const requests: RecordedRequest[] = [];
let respond: (request: IncomingMessage, response: ServerResponse) => void;
const server = createServer(async (request, response) => {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const body = Buffer.concat(chunks).toString();
  requests.push({ method: request.method, url: request.url, authorization: request.headers.authorization, body });
  respond(request, response);
});
let apiUrl: string;
let directory: string;
const catalog = { tools: [{ name: "search_markets", description: "Search markets", inputSchema: { type: "object" }, requiredScope: "read" }] };

beforeAll(async () => {
  await promisify(execFile)("npm", ["run", "build"]);
  directory = await mkdtemp(join(tmpdir(), "hl-cli-test-"));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Test server failed to start");
  apiUrl = `http://127.0.0.1:${address.port}`;
}, 30_000);

beforeEach(() => {
  requests.length = 0;
  respond = (_request, response) => {
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify(catalog));
  };
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  await rm(directory, { recursive: true, force: true });
});

function run(args: string[], stdin = "", token: string | null = "test-token"): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["dist/index.mjs", "--api-url", apiUrl, ...args], {
      env: { ...process.env, HOME: directory, USERPROFILE: directory, HL_TOKEN: token ?? undefined },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => stdout += chunk);
    child.stderr.setEncoding("utf8").on("data", (chunk) => stderr += chunk);
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
    child.stdin.end(stdin);
  });
}

describe("built CLI against the HTTP API", () => {
  it("lists the server catalog and can inspect a single schema", async () => {
    const result = await run(["tools"]);
    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual(catalog);
    expect(result.stderr).toBe("");
    expect(requests[0]).toMatchObject({ method: "GET", url: "/api/v1/tools", authorization: "Bearer test-token" });
    expect(JSON.parse((await run(["tools", "search_markets"])).stdout)).toEqual(catalog.tools[0]);
    expect((await run(["tools", "missing_tool"])).code).toBe(1);
  });

  it.each(["--args", "--file", "--stdin"])("forwards exact arguments using %s", async (source) => {
    const result = { content: [{ type: "text", text: "Submitted" }], structuredContent: { orderID: "1" } };
    respond = (_request, response) => response.end(JSON.stringify(result));
    const args = { signed_body: '{ "order": {"signature":"signed-value"} }', auth: { signature: "signature-value" } };
    const input = JSON.stringify(args);
    const file = join(directory, "order.json");
    await writeFile(file, input);
    const options = source === "--stdin" ? [source] : [source, source === "--file" ? file : input];
    const output = await run(["call", "submit_polymarket_order", ...options], source === "--stdin" ? input : "");
    expect(output.code).toBe(0);
    expect(JSON.parse(output.stdout)).toEqual(result);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ method: "POST", url: "/api/v1/tools/submit_polymarket_order" });
    expect(JSON.parse(requests[0].body)).toEqual({ arguments: args });
  });

  it("uses an empty arguments object when none is supplied", async () => {
    respond = (_request, response) => response.end('{"content":[]}');
    expect((await run(["call", "list_polymarket_markets"])).code).toBe(0);
    expect(JSON.parse(requests[0].body)).toEqual({ arguments: {} });
  });

  it.each([
    ["--args", "[]"], ["--args", "null"], ["--args", "1"], ["--args", "{"],
    ["--args", "{}", "--stdin"], ["--args", "{}", "--file", "missing.json"],
  ])("rejects invalid or ambiguous arguments before requesting the API: %j", async (...options) => {
    const output = await run(["call", "search_markets", ...options]);
    expect(output.code).toBe(1);
    expect(output.stdout).toBe("");
    expect(JSON.parse(output.stderr).error).toBeTypeOf("string");
    expect(requests).toHaveLength(0);
  });

  it.each([200, 502])("preserves structured tool errors and exits nonzero on HTTP %i", async (status) => {
    const result = {
      content: [{ type: "text", text: "Provider unavailable" }], isError: true,
      structuredContent: { error: "Provider unavailable", status, retry_after_seconds: 30 },
    };
    respond = (_request, response) => response.writeHead(status).end(JSON.stringify(result));
    const output = await run(["call", "search_markets"]);
    expect(output.code).toBe(1);
    expect(JSON.parse(output.stdout)).toEqual(result);
    expect(output.stderr).toBe("");
    expect(requests).toHaveLength(1);
  });

  it("fails HTTP errors without retrying or mixing diagnostics into stdout", async () => {
    respond = (_request, response) => { response.statusCode = 403; response.end('{"error":"Missing trade scope"}'); };
    const output = await run(["call", "submit_polymarket_order"]);
    expect(output.code).toBe(1);
    expect(output.stdout).toBe("");
    expect(JSON.parse(output.stderr).error).toContain("Missing trade scope");
    expect(requests).toHaveLength(1);
  });

  it.each([
    '{"details":{"arguments":{"query":"private-input"}}}',
    '<html>private-input</html>',
    'upstream debug: private-input',
  ])("omits unexpected HTTP error bodies from diagnostics (%#)", async (body) => {
    respond = (_, response) => response.writeHead(502).end(body);
    const result = await run(["--verbose", "call", "example"]);
    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("API error 502");
    expect(result.stderr).not.toContain("private-input");
    expect(requests).toHaveLength(1);
  });

  it("refuses redirects instead of forwarding credentials", async () => {
    respond = (_request, response) => { response.writeHead(307, { Location: `${apiUrl}/redirected` }); response.end(); };
    const output = await run(["call", "submit_polymarket_order"]);
    expect(output.code).toBe(1);
    expect(requests).toHaveLength(1);
  });

  it("validates auth against the same catalog without exposing the token", async () => {
    const output = await run(["auth", "status"]);
    expect(output.code).toBe(0);
    expect(JSON.parse(output.stdout)).toEqual({ authenticated: true, api_url: apiUrl });
    expect(output.stdout + output.stderr).not.toContain("test-token");
    expect(requests[0].url).toBe("/api/v1/tools");
  });

  it("keeps a working login after a rejected replacement and clears it on logout", async () => {
    const login = await run(["auth", "login"], "", "  good-token  ");
    expect(login.code).toBe(0);
    expect(login.stdout + login.stderr).not.toContain("good-token");
    respond = (req, res) => {
      if (req.headers.authorization !== "Bearer good-token") res.writeHead(401).end();
      else res.end(JSON.stringify(catalog));
    };
    expect((await run(["auth", "login"], "", "bad-token")).code).toBe(1);
    expect((await run(["auth", "status"], "", null)).code).toBe(0);
    expect((await run(["auth", "logout"], "", null)).code).toBe(0);
    expect((await run(["auth", "status"], "", null)).code).toBe(1);
    expect(requests.map(r => r.url)).toEqual(Array(3).fill("/api/v1/tools"));
  });

  it("removes research workflows from help", async () => {
    const output = await run(["--help"]);
    expect(output.code).toBe(0);
    expect(output.stdout).toContain("tools [name]");
    expect(output.stdout).not.toMatch(/research|brief|signal|profile|ensemble/);
  });
});

describe("saved files", () => {
  const id = "11111111-1111-4111-8111-111111111111";
  const path = "data/my report.csv";
  const contents = "name,value\r\n£,5\r\n";
  const sha256 = createHash("sha256").update(contents).digest("hex");
  const file = { path, size: Buffer.byteLength(contents), sha256, revision: id };
  const uploads = "/api/v1/workspace/uploads";
  const signed = "/storage?signature=private";
  const reservation = () => JSON.stringify({
    id, upload: { method: "PUT", url: apiUrl + signed, headers: { "If-None-Match": "*", "Content-Type": "text/csv" } },
  });

  it("distinguishes a rejected token from a missing write permission", async () => {
    respond = (_, response) => { response.writeHead(401).end('{"error":"Rejected test-token."}'); };
    const rejected = await run(["auth", "login"]);
    expect(rejected.code).toBe(1);
    expect(rejected.stderr).toContain("HL_TOKEN");
    expect(rejected.stderr).not.toContain("test-token");
    expect(requests[0].url).toBe("/api/v1/tools");
    const source = join(directory, "readonly.csv");
    await writeFile(source, contents);
    respond = (_, response) => { response.writeHead(403).end('{"error":"The workspace:write permission is required for test-token."}'); };
    const denied = await run(["files", "upload", source, path]);
    expect(denied.code).toBe(1);
    expect(denied.stderr).toContain("workspace:write");
    expect(denied.stderr).not.toMatch(/auth login|test-token/);
    expect(requests).toHaveLength(2);
  });

  it("rejects oversized uploads and directories before reserving storage", async () => {
    const source = join(directory, "oversized.csv");
    await writeFile(source, "");
    await truncate(source, 25 * 1024 * 1024 + 1);
    for (const input of [source, directory]) {
      const result = await run(["files", "upload", input, path]);
      expect(result.code).toBe(1);
      expect(result.stderr).toContain("regular file up to 25 MB");
    }
    expect(requests).toHaveLength(0);
  });

  it("rejects a different revision before using the download URL", async () => {
    respond = (_, response) => response.end(JSON.stringify({ file, url: apiUrl + signed }));
    const dest = join(directory, "wrong.csv");
    const result = await run(["files", "download", path, dest, "--revision", id.replace("1111", "2222")]);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("different saved file or revision");
    expect(requests).toHaveLength(1);
    await expect(readFile(dest)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("lists and reads via the workspace routes without logging file paths", async () => {
    const list = { enabled: true, files: [file], usage: { files: 1 } };
    respond = (_, response) => response.end(JSON.stringify(list));
    expect(JSON.parse((await run(["files", "list", "--prefix", "data/"])).stdout)).toEqual(list);
    expect(requests[0].url).toBe("/api/v1/workspace?prefix=data%2F");
    respond = (_, response) => response.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" }).end(contents);
    const result = await run(["--verbose", "files", "read", path, "--revision", id]);
    expect(JSON.parse(result.stdout)).toEqual({ path, text: contents });
    expect(requests[1]).toMatchObject({
      method: "GET", authorization: "Bearer test-token",
      url: `/api/v1/workspace/content?path=data%2Fmy+report.csv&revision=${id}`,
    });
    expect(result.stderr).not.toMatch(/report|test-token|revision/);
  });

  it("requires the exact text/plain media type before returning saved content", async () => {
    respond = (_, response) => response.writeHead(200, { "Content-Type": "text/plain-extra" }).end(contents);
    const result = await run(["files", "read", path]);
    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("invalid text file");
  });

  it("enforces the text preview limit in bytes across chunks", async () => {
    const chunk = "£".repeat(512 * 1024);
    let extra = "";
    respond = (_, response) => {
      response.writeHead(200, { "Content-Type": "text/plain" });
      response.write(chunk);
      response.end(chunk + extra);
    };
    const args = ["files", "read", path];
    expect(JSON.parse((await run(args)).stdout).text).toBe(chunk + chunk);
    extra = "!";
    const result = await run(args);
    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("2 MB");
  });

  it("reserves the byte length and digest, sends only signed headers to storage and commits once", async () => {
    const source = join(directory, "upload.csv");
    await writeFile(source, contents);
    respond = (request, response) => {
      if (request.url === uploads) response.writeHead(201).end(reservation());
      else if (request.url === signed && request.headers["if-none-match"] === "*") response.end();
      else if (request.url === uploads + "/" + id) response.end(JSON.stringify({ file }));
      else response.writeHead(400).end();
    };
    const result = await run(["--verbose", "files", "upload", source, path, "--expected-revision", id]);
    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({ file });
    expect(JSON.parse(requests[0].body)).toEqual({ path, size: file.size, sha256, expectedRevision: id });
    expect(requests).toMatchObject([
      { method: "POST", url: uploads, authorization: "Bearer test-token" },
      { method: "PUT", url: signed, authorization: undefined, body: contents },
      { method: "POST", url: uploads + "/" + id, authorization: "Bearer test-token" },
    ]);
    expect(result.stderr).not.toMatch(/private|test-token|report|storage|name,value/);
  });

  it.each(["redirect", "conflict"])("releases only the reservation after a %s without retrying", async (failure) => {
    const source = join(directory, "failed.csv");
    await writeFile(source, contents);
    respond = (request, response) => {
      if (request.url === uploads) response.end(reservation());
      else if (request.method === "DELETE") response.writeHead(204).end();
      else if (failure === "redirect") response.writeHead(307, { Location: apiUrl + "/unexpected" }).end();
      else if (request.method === "PUT") response.end();
      else response.writeHead(409).end('{"error":"This file changed during upload."}');
    };
    const result = await run(["--verbose", "files", "upload", source, path]);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain(failure === "redirect" ? "transfer failed" : "file changed");
    expect(result.stderr).not.toMatch(/private|test-token/);
    expect(requests.map(r => r.method)).toEqual(failure === "redirect"
      ? ["POST", "PUT", "DELETE"] : ["POST", "PUT", "POST", "DELETE"]);
    expect(requests.at(-1)).toMatchObject({ url: uploads + "/" + id, authorization: "Bearer test-token" });
  });

  it.each(["http://storage.example", "https://user:pass@storage.example", "authorization"])(
    "rejects unsafe storage details (%s) and cancels without exposing the signed URL", async (unsafe) => {
      const source = join(directory, "unsafe.csv");
      await writeFile(source, contents);
      const data = JSON.parse(reservation());
      if (unsafe === "authorization") data.upload.headers.Authorization = "hidden";
      else data.upload.url = unsafe + signed;
      respond = (request, response) => {
        if (request.method === "DELETE") response.writeHead(204).end();
        else response.end(JSON.stringify(data));
      };
      const result = await run(["--verbose", "files", "upload", source, path]);
      expect(result.code).toBe(1);
      expect(result.stderr).not.toMatch(/private|hidden|test-token|pass/);
      expect(requests.map(r => r.method)).toEqual(["POST", "DELETE"]);
    },
  );

  it("verifies downloads, never overwrites local files and keeps signed URLs private", async () => {
    const dest = join(directory, "download.csv");
    let body = contents;
    respond = (request, response) => {
      if (request.url === signed) response.end(body);
      else response.end(JSON.stringify({ file, url: apiUrl + signed }));
    };
    const args = ["--verbose", "files", "download", path, dest];
    const result = await run(args);
    expect(result.code).toBe(0);
    expect(requests[1]).toMatchObject({ method: "GET", url: signed, authorization: undefined });
    expect(result.stderr + result.stdout).not.toContain("private");
    expect(await readFile(dest, "utf8")).toBe(contents);
    expect((await run(args)).code).toBe(1);
    body = contents.replace("5", "6");
    expect((await run([...args.slice(0, -1), dest + ".bad"])).code).toBe(1);
    await expect(readFile(dest + ".bad")).rejects.toMatchObject({ code: "ENOENT" });
  });
});
