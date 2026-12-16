import { chmodSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  return { ...fs, chmodSync: vi.fn(fs.chmodSync), renameSync: vi.fn(fs.renameSync) };
});

const state = vi.hoisted(() => ({ directory: "" }));
vi.mock("node:os", async (original) => ({
  ...await original<typeof import("node:os")>(),
  homedir: () => state.directory,
}));

let config: typeof import("./config.js");
beforeAll(async () => {
  state.directory = mkdtempSync(join(tmpdir(), "hl-config-test-"));
  config = await import("./config.js");
});
afterAll(() => rmSync(state.directory, { recursive: true, force: true }));
const storage = () => join(state.directory, ".hedgelayer");
beforeEach(() => {
  rmSync(storage(), { force: true, recursive: true });
  mkdirSync(storage(), { mode: 0o700 });
});
afterEach(() => {
  vi.mocked(chmodSync).mockReset();
  vi.mocked(renameSync).mockReset();
  vi.unstubAllGlobals();
});

describe("configuration", () => {
  it.skipIf(process.platform === "win32")("restricts existing storage before replacing a token", async () => {
    config.saveConfig({ api_url: "https://test.example", token: "old-token" });
    const fs = await vi.importActual<typeof import("node:fs")>("node:fs");
    fs.chmodSync(join(state.directory, ".hedgelayer"), 0o755);
    fs.chmodSync(config.configPath(), 0o644);
    vi.mocked(chmodSync).mockImplementation((path, mode) => {
      expect(readFileSync(config.configPath(), "utf8")).toContain("old-token");
      fs.chmodSync(path, mode);
    });
    config.saveConfig({ api_url: "https://test.example", token: "new-token" });
    expect(statSync(join(state.directory, ".hedgelayer")).mode & 0o777).toBe(0o700);
    expect(statSync(config.configPath()).mode & 0o777).toBe(0o600);
    expect(config.loadConfig().token).toBe("new-token");
  });

  it.skipIf(process.platform === "win32").each(["chmod", "rename"])(
    "preserves the original and cleans up temporary credentials on %s failure", (operation) => {
      config.saveConfig({ api_url: "https://test.example", token: "old-token" });
      const fail = () => { throw new Error("Permission denied"); };
      if (operation === "chmod") vi.mocked(chmodSync).mockImplementationOnce(fail);
      else vi.mocked(renameSync).mockImplementationOnce(fail);
      expect(() => config.saveConfig({ api_url: "https://test.example", token: "new-token" })).toThrow("Permission denied");
      expect(config.loadConfig().token).toBe("old-token");
      expect(readdirSync(storage())).toEqual(["config.json"]);
    },
  );

  it.skipIf(process.platform === "win32").each(["symlink", "hardlink", "directory link"])(
    "refuses %s credential storage and leaves the target intact", (kind) => {
      const targetDir = mkdtempSync(join(state.directory, "target-"));
      const target = join(targetDir, "config.json");
      writeFileSync(target, "original", { mode: 0o644 });
      const mode = statSync(target).mode;
      if (kind === "directory link") {
        rmSync(storage(), { recursive: true });
        symlinkSync(targetDir, storage());
        expect(() => config.clearConfig()).toThrow("Unsafe credential storage");
      } else if (kind === "symlink") symlinkSync(target, config.configPath());
      else linkSync(target, config.configPath());
      expect(() => config.loadConfig()).toThrow("Unsafe credential storage");
      expect(() => config.saveConfig({ api_url: "https://test.example", token: "secret" })).toThrow("Unsafe credential storage");
      expect(readFileSync(target, "utf8")).toBe("original");
      expect(statSync(target).mode).toBe(mode);
    },
  );

  it.skipIf(process.platform === "win32")("rejects configuration writable by other users", () => {
    config.saveConfig({ api_url: "https://test.example", token: "test-token" });
    chmodSync(config.configPath(), 0o660);
    expect(() => config.loadConfig()).toThrow("Unsafe credential storage");
    chmodSync(config.configPath(), 0o600);
    chmodSync(storage(), 0o777);
    expect(() => config.loadConfig()).toThrow("Unsafe credential storage");
  });

  it.skipIf(process.platform === "win32").each([0o640, 0o604, 0o644])(
    "refuses to load credentials readable by other users (mode %i)", (mode) => {
      config.saveConfig({ api_url: "https://test.example", token: "test-token" });
      chmodSync(config.configPath(), mode);
      expect(() => config.loadConfig()).toThrow("0600");
      expect(statSync(config.configPath()).mode & 0o777).toBe(mode);
      config.clearConfig();
      expect(config.loadConfig().token).toBeNull();
    },
  );

  it("uses inherited Windows ACLs", () => {
    vi.stubGlobal("process", { ...process, platform: "win32" });
    vi.mocked(chmodSync).mockImplementation(() => { throw new Error("No POSIX permissions"); });
    expect(() => config.saveConfig({ api_url: "https://test.example", token: "test-token" })).not.toThrow();
    expect(config.loadConfig().token).toBe("test-token");
  });

  it("saves tokens with private permissions, including overwriting an existing file", () => {
    config.saveConfig({ api_url: "https://test.example", token: "test-secret" });
    expect(statSync(config.configPath()).mode & 0o777).toBe(0o600);
    expect(config.loadConfig()).toEqual({ api_url: "https://test.example", token: "test-secret" });
    expect(readFileSync(config.configPath(), "utf8")).toContain("test-secret");
    chmodSync(config.configPath(), 0o644);
    config.saveConfig({ api_url: "https://test.example", token: "replacement" });
    expect(statSync(config.configPath()).mode & 0o777).toBe(0o600);
    expect(config.loadConfig().token).toBe("replacement");
  });

  it("handles invalid configuration without sending non-string credentials", () => {
    writeFileSync(config.configPath(), '{"token":{"secret":true},"api_url":42}', { mode: 0o600 });
    expect(config.loadConfig()).toEqual({ api_url: "https://hedgelayer.ai", token: null });
    writeFileSync(config.configPath(), '{"token":"no-origin"}');
    expect(config.loadConfig().token).toBeNull();
    writeFileSync(config.configPath(), "bad-json");
    expect(config.loadConfig().token).toBeNull();
  });

  it("removes saved credentials", () => {
    config.clearConfig();
    config.clearConfig();
    expect(config.loadConfig().token).toBeNull();
  });
});
