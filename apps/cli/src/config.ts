import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface CliConfig {
  apiUrl: string;
  token?: string;
}

export const DEFAULT_API_URL = "http://127.0.0.1:4310";

export function configFilePath(): string {
  const base = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
  return path.join(base, "reellog", "config.json");
}

export function loadStoredConfig(): Partial<CliConfig> {
  const file = configFilePath();
  if (!fs.existsSync(file)) return {};
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as Partial<CliConfig>;
  } catch {
    return {};
  }
}

export function saveStoredConfig(next: Partial<CliConfig>) {
  const file = configFilePath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(next, null, 2) + "\n", { mode: 0o600 });
}

export function resolveConfig(overrides?: { apiUrl?: string; token?: string }): CliConfig {
  const stored = loadStoredConfig();
  const rawUrl =
    overrides?.apiUrl || process.env.REEL_API_URL || stored.apiUrl || DEFAULT_API_URL;
  const token =
    overrides?.token || process.env.REEL_API_TOKEN || stored.token || undefined;

  return {
    apiUrl: rawUrl.replace(/\/+$/, ""),
    token: token?.trim() || undefined,
  };
}

export function maskToken(token?: string): string {
  if (!token) return "(not set)";
  if (token.length <= 8) return "****";
  return `${token.slice(0, 4)}...${token.slice(-4)}`;
}
