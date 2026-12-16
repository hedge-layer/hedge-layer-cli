import { randomUUID } from "node:crypto";
import {
  chmodSync, closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync,
  readFileSync, renameSync, unlinkSync, writeFileSync, type Stats,
} from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

const CONFIG_DIR = join(homedir(), ".hedgelayer");
const CONFIG_FILE = join(CONFIG_DIR, "config.json");

export const DEFAULT_API_URL = "https://hedgelayer.ai";

export interface Config {
  api_url: string;
  token: string | null;
}

function defaultConfig(): Config {
  return { api_url: DEFAULT_API_URL, token: null };
}

function checkStorage(stat: Stats, directory: boolean): void {
  const expectedType = directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1;
  const unsafePermissions = process.platform !== "win32" &&
    (stat.uid !== process.getuid?.() || (stat.mode & 0o022) !== 0);
  if (!expectedType || unsafePermissions) {
    throw new Error("Unsafe credential storage. Use a private, user-owned ~/.hedgelayer directory and a regular config.json file.");
  }
}

function checkDirectory(): boolean {
  const stat = lstatSync(CONFIG_DIR, { throwIfNoEntry: false });
  if (!stat) return false;
  checkStorage(stat, true);
  return true;
}

export function loadConfig(): Config {
  if (!checkDirectory()) return defaultConfig();
  const stat = lstatSync(CONFIG_FILE, { throwIfNoEntry: false });
  if (!stat) return defaultConfig();
  checkStorage(stat, false);
  const fd = openSync(CONFIG_FILE, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const opened = fstatSync(fd);
    checkStorage(opened, false);
    if (process.platform !== "win32" && (opened.mode & 0o044) !== 0) {
      throw new Error("Unsafe credential storage. Check ownership and set ~/.hedgelayer/config.json to mode 0600. Rotate the token if others had access.");
    }
    const parsed = JSON.parse(readFileSync(fd, "utf8"));
    if (typeof parsed?.api_url !== "string") return defaultConfig();
    return {
      api_url: parsed.api_url,
      token: typeof parsed.token === "string" ? parsed.token : null,
    };
  } catch (error) {
    if (error instanceof SyntaxError) return defaultConfig();
    throw error;
  } finally {
    closeSync(fd);
  }
}

export function saveConfig(config: Config): void {
  mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
  if (!checkDirectory()) throw new Error("Missing credential directory.");
  if (process.platform !== "win32") chmodSync(CONFIG_DIR, 0o700);
  const stat = lstatSync(CONFIG_FILE, { throwIfNoEntry: false });
  if (stat) checkStorage(stat, false);

  // Always replace the directory entry. Never truncate or chmod a linked target.
  const temporary = join(CONFIG_DIR, `.config-${randomUUID()}.tmp`);
  const fd = openSync(temporary, "wx", 0o600);
  try {
    try {
      writeFileSync(fd, JSON.stringify(config, null, 2) + "\n", "utf8");
    } finally {
      closeSync(fd);
    }
    renameSync(temporary, CONFIG_FILE);
  } catch (error) {
    unlinkSync(temporary);
    throw error;
  }
}

export function clearConfig(): void {
  if (!checkDirectory()) return;
  try {
    unlinkSync(CONFIG_FILE);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

export function configPath(): string {
  return CONFIG_FILE;
}
