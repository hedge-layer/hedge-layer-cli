import { createHash } from "node:crypto";
import { ApiClient, validateTransport } from "./client.js";

const workspace = "/api/v1/workspace";
const MAX_VIEW_BYTES = 2 * 1024 * 1024;
export const MAX_FILE_BYTES = 25 * 1024 * 1024;

interface Reservation {
  id: string;
  upload: { url: string; method: "PUT"; headers: Record<string, string> };
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

// Signed storage URLs are credentials. Keep them separate from API authorization,
// redirects, diagnostics and error bodies.
async function transfer(apiUrl: string, url: string, init: RequestInit): Promise<Response> {
  let response: Response;
  try {
    const target = validateTransport(url);
    // Only local HTTP development servers can request plaintext loopback transfers.
    if (target.protocol === "http:" && !apiUrl.startsWith("http:")) throw new Error();
    const headers = new Headers(init.headers);
    if (headers.has("authorization") || headers.has("cookie")) throw new Error();
    response = await fetch(target, {
      ...init, headers, redirect: "error", credentials: "omit", signal: AbortSignal.timeout(65_000),
    });
  } catch {
    throw new Error("Saved file transfer failed. Check the storage connection.");
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Storage transfer failed (HTTP ${response.status}).`);
  }
  return response;
}

function fileQuery(path: string, revision?: string): string {
  const query = new URLSearchParams({ path });
  if (revision !== undefined) query.set("revision", revision);
  return query.toString();
}

export class WorkspaceClient extends ApiClient {
  async list(prefix?: string) {
    const query = prefix ? `?${new URLSearchParams({ prefix })}` : "";
    const result = await this.request<{ enabled: boolean; files?: unknown[] }>("GET", workspace + query);
    if (typeof result?.enabled !== "boolean" || (result.enabled && !Array.isArray(result.files))) {
      throw new Error("API returned an invalid file list.");
    }
    return result;
  }

  async read(path: string, revision?: string) {
    const response = await this.send("GET", `${workspace}/content?${fileQuery(path, revision)}`);
    if (response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "text/plain") {
      await response.body?.cancel();
      throw new Error("API returned an invalid text file.");
    }
    // Count decoded response bytes even when Content-Length is absent or compressed.
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of response.body ?? []) {
      size += chunk.byteLength;
      if (size > MAX_VIEW_BYTES) throw new Error("Text preview exceeded 2 MB. Use hl files download.");
      chunks.push(chunk);
    }
    return { path, text: new TextDecoder().decode(Buffer.concat(chunks, size)) };
  }

  async download(path: string, revision?: string) {
    const { url, file } = await this.request<{
      url: string; file: { path: string; revision: string; size: number; sha256: string };
    }>(
      "GET", `${workspace}/files?${fileQuery(path, revision)}`,
    );
    if (file?.path !== path || (revision !== undefined && file.revision !== revision)) {
      throw new Error("API returned metadata for a different saved file or revision.");
    }
    if (!Number.isSafeInteger(file.size) || file.size < 0 || file.size > MAX_FILE_BYTES) {
      throw new Error("API returned an invalid file size.");
    }
    const response = await transfer(this.apiUrl, url, { method: "GET" });
    const bytes = Buffer.alloc(file.size);
    let offset = 0;
    for await (const chunk of response.body ?? []) {
      if (offset + chunk.length > file.size) throw new Error("Download exceeded the saved file size.");
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    if (offset !== file.size || sha256(bytes) !== file.sha256) throw new Error("Download did not match the saved file.");
    return { bytes, file };
  }

  async upload(path: string, bytes: Buffer<ArrayBuffer>, expectedRevision?: string) {
    const digest = sha256(bytes);
    const { id, upload } = await this.request<Reservation>("POST", `${workspace}/uploads`, {
      path, size: bytes.length, sha256: digest, expectedRevision,
    });
    if (typeof id !== "string" || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)) {
      throw new Error("API returned an invalid upload ID.");
    }
    const reservation = `${workspace}/uploads/${id}`;
    try {
      if (upload?.method !== "PUT" || !upload.headers) throw new Error("API returned an invalid upload.");
      const response = await transfer(this.apiUrl, upload.url, { method: "PUT", headers: upload.headers, body: bytes });
      await response.body?.cancel();
      const { file } = await this.request<{ file: { path: string; size: number; sha256: string } }>("POST", reservation);
      if (file?.path !== path || file.size !== bytes.length || file.sha256 !== digest) {
        throw new Error("API returned an invalid upload result. Check hl files list before trying again.");
      }
      return { file };
    } catch (error) {
      // Release only the pending reservation. This never deletes a committed file.
      await this.send("DELETE", reservation).catch(() => {});
      throw error;
    }
  }
}
