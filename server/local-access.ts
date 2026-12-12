import { randomUUID } from "node:crypto";

export const sessionLifetime = 12 * 60 * 60 * 1000;

// Keep command-line tools working without allowing another web page to spend
// the local API key, read the journal or clear a ledger through a loopback URL.
export function isLocalRequest(host?: string, origin?: string, site?: string) {
  if (!host || !/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i.test(host)) {
    return false;
  }
  if (site !== undefined && site !== "same-origin" && site !== "none") return false;
  try {
    const expected = new URL(`http://${host}`).origin;
    return origin === undefined || origin === expected;
  } catch {
    return false;
  }
}

export class SessionKeys {
  private keys = new Map<string, { key: string; revision: string; expires: number; timer: NodeJS.Timeout }>();

  lookup(id?: string) {
    if (!id) return;
    const entry = this.keys.get(id);
    if (!entry) return;
    if (entry.expires > Date.now()) return { key: entry.key, revision: entry.revision };
    this.remove(id);
  }

  get(id?: string) {
    return this.lookup(id)?.key;
  }

  activate(key: string, previousId?: string) {
    this.remove(previousId);
    // Rotate even when a caller supplied a syntactically valid cookie.
    const id = randomUUID();
    const timer = setTimeout(() => this.remove(id), sessionLifetime);
    timer.unref();
    this.keys.set(id, { key, revision: randomUUID(), expires: Date.now() + sessionLifetime, timer });
    return id;
  }

  remove(id?: string) {
    if (!id) return;
    const entry = this.keys.get(id);
    if (entry) clearTimeout(entry.timer);
    this.keys.delete(id);
  }
}
