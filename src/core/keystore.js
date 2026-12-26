import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const POWERSHELL = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

function dpapi(operation, base64) {
  // The value travels through standard input, never through the command line.
  const script = `$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()); [Console]::Out.Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${operation}($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)))`;
  return execFileSync(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', script], { input: base64, encoding: 'utf8', timeout: 60_000, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }).trim();
}

function writeNew(file, text) {
  fs.writeFileSync(file, text, { flag: 'wx', mode: 0o600 });
}

/** The main key in a file beside the database, protected only by the file rights. */
export function fileKeyStore(dataDir) {
  const file = path.join(dataDir, 'secret.key');
  return {
    kind: 'file',
    load() {
      if (!fs.existsSync(file)) writeNew(file, crypto.randomBytes(32).toString('base64'));
      const key = Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'base64');
      if (key.length !== 32) throw new Error(`The key file ${file} is damaged.`);
      return key;
    },
  };
}

/** The main key encrypted by Windows for the current user. */
export function dpapiKeyStore(dataDir) {
  const file = path.join(dataDir, 'secret.dpapi');
  return {
    kind: 'dpapi',
    load() {
      if (!fs.existsSync(file)) {
        const fresh = crypto.randomBytes(32).toString('base64');
        writeNew(file, dpapi('Protect', fresh));
        return Buffer.from(fresh, 'base64');
      }
      try {
        const key = Buffer.from(dpapi('Unprotect', fs.readFileSync(file, 'utf8').trim()), 'base64');
        if (key.length === 32) return key;
      } catch (error) {
        // Only a definite refusal by Windows means that the key is lost; a slow or missing PowerShell does not.
        if (error.status !== 1) throw new Error(`Windows did not decrypt the key file in time (${error.code ?? error.message}). Please start again.`);
      }
      throw new KeyUnreadable(file);
    },
    /** Puts the unreadable key aside, after which passwords and keys have to be entered again. */
    reset() {
      if (fs.existsSync(file)) fs.renameSync(file, `${file}.${Date.now()}.old`);
    },
  };
}

export class KeyUnreadable extends Error {
  constructor(file) {
    super(`The key file ${file} belongs to another Windows user or another PC.`);
    this.name = 'KeyUnreadable';
  }
}

export const defaultKeyStore = (dataDir) => (process.platform === 'win32' ? dpapiKeyStore(dataDir) : fileKeyStore(dataDir));
