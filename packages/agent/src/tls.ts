import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const CLSH_DIR = join(homedir(), '.clsh');
const CERT_PATH = join(CLSH_DIR, 'cert.pem');
const KEY_PATH = join(CLSH_DIR, 'key.pem');

/**
 * Returns TLS credentials (cert + key) for the local HTTPS server.
 * Generates a self-signed certificate on first run using openssl.
 * Returns null if openssl is unavailable.
 */
export function getOrCreateTLSCredentials(): { cert: string; key: string } | null {
  // Return existing cert if valid
  if (existsSync(CERT_PATH) && existsSync(KEY_PATH)) {
    try {
      return {
        cert: readFileSync(CERT_PATH, 'utf-8'),
        key: readFileSync(KEY_PATH, 'utf-8'),
      };
    } catch {
      // Regenerate if unreadable
    }
  }

  // Generate self-signed cert with openssl
  try {
    mkdirSync(CLSH_DIR, { recursive: true });

    execFileSync('openssl', [
      'req', '-x509',
      '-newkey', 'ec',
      '-pkeyopt', 'ec_paramgen_curve:prime256v1',
      '-keyout', KEY_PATH,
      '-out', CERT_PATH,
      '-days', '365',
      '-nodes',
      '-subj', '/CN=clsh-local',
      '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1',
    ], { stdio: 'ignore' });

    // Restrict key file permissions
    writeFileSync(KEY_PATH, readFileSync(KEY_PATH), { mode: 0o600 });

    return {
      cert: readFileSync(CERT_PATH, 'utf-8'),
      key: readFileSync(KEY_PATH, 'utf-8'),
    };
  } catch {
    // openssl not available or failed — fall back to HTTP
    return null;
  }
}
