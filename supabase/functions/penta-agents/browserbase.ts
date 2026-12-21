// Browserbase adapter for BrowserDriver (cloud browser for MaidsCore).
//
// API (from @browserbasehq/sdk 2.31.0, the official client):
//   POST https://api.browserbase.com/v1/sessions        header X-BB-API-Key
//     body { projectId?, timeout (seconds), keepAlive, browserSettings }
//     -> { id, connectUrl, ... }   connectUrl = Chrome DevTools websocket
//   POST https://api.browserbase.com/v1/sessions/{id}   { status: "REQUEST_RELEASE" }
//     ends the session early (stops billing).
//
// Privacy: recordSession + logSession are OFF, so Browserbase keeps no
// replay or log of the login. allowedDomains locks the browser to the
// MaidsCore domain. The password is typed with Input.insertText (like a
// keyboard), never put inside a script or an error message.
//
// Talks to the browser with a small DevTools client over Deno's WebSocket
// (no Playwright/Puppeteer in the edge function).
import type { BrowserDriver } from "./browser.ts";

const API = "https://api.browserbase.com";
const SESSION_SECONDS = 300;
const STEP_MS = 20_000;

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> };

class Cdp {
  private ws: WebSocket;
  private seq = 0;
  private pending = new Map<number, Pending>();
  private waiters: Array<{ method: string; resolve: () => void }> = [];
  sessionId: string | null = null;

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.onmessage = (ev) => {
      let msg: { id?: number; result?: unknown; error?: { message?: string }; method?: string };
      try { msg = JSON.parse(String(ev.data)); } catch { return; }
      if (msg.id != null) {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        clearTimeout(p.timer);
        if (msg.error) p.reject(new Error(String(msg.error.message || "browser error").slice(0, 200)));
        else p.resolve(msg.result);
      } else if (msg.method) {
        this.waiters = this.waiters.filter((w) => {
          if (w.method !== msg.method) return true;
          w.resolve();
          return false;
        });
      }
    };
    ws.onclose = () => {
      for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error("browser connection closed")); }
      this.pending.clear();
    };
  }

  static connect(url: string): Promise<Cdp> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      const t = setTimeout(() => { try { ws.close(); } catch { /* */ } reject(new Error("browser connect timed out")); }, STEP_MS);
      ws.onopen = () => { clearTimeout(t); resolve(new Cdp(ws)); };
      ws.onerror = () => { clearTimeout(t); reject(new Error("browser connect failed")); };
    });
  }

  // deno-lint-ignore no-explicit-any
  send(method: string, params: Record<string, unknown> = {}, browserLevel = false): Promise<any> {
    const id = ++this.seq;
    const msg: Record<string, unknown> = { id, method, params };
    if (!browserLevel && this.sessionId) msg.sessionId = this.sessionId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`${method} timed out`)); }, STEP_MS);
      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify(msg));
    });
  }

  waitFor(method: string, ms: number): Promise<void> {
    return new Promise((resolve) => {
      const t = setTimeout(() => { this.waiters = this.waiters.filter((w) => w.resolve !== done); resolve(); }, ms);
      const done = () => { clearTimeout(t); resolve(); };
      this.waiters.push({ method, resolve: done });
    });
  }

  close() { try { this.ws.close(); } catch { /* */ } }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Base domain of the login page, e.g. "maidscore.com" from "https://app.maidscore.com/login".
export function baseDomain(url: string): string {
  return new URL(url).hostname.split(".").slice(-2).join(".");
}

export class BrowserbaseDriver implements BrowserDriver {
  private apiKey: string;
  private projectId: string | null;
  private sessionId: string | null = null;
  private cdp: Cdp | null = null;
  private domain: string | null = null;

  private apiBase: string;

  // apiBase is only for tests (a fake Browserbase); production uses the real API.
  constructor(apiKey: string, projectId: string | null, apiBase: string = API) {
    this.apiKey = apiKey;
    this.projectId = projectId;
    this.apiBase = apiBase;
  }

  private async api(path: string, body: Record<string, unknown>) {
    const res = await fetch(`${this.apiBase}${path}`, {
      method: "POST",
      headers: { "X-BB-API-Key": this.apiKey, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`Browserbase ${res.status}: ${text.slice(0, 160)}`);
    return text ? JSON.parse(text) : {};
  }

  private async start(domain: string) {
    const body: Record<string, unknown> = {
      timeout: SESSION_SECONDS,
      keepAlive: false,
      browserSettings: { recordSession: false, logSession: false, blockAds: true, allowedDomains: [domain] },
      userMetadata: { app: "penta-agents" },
    };
    if (this.projectId) body.projectId = this.projectId;
    const s = await this.api("/v1/sessions", body);
    if (!s?.id || !s?.connectUrl) throw new Error("Browserbase did not return a session");
    this.sessionId = s.id;
    this.domain = domain;
    const cdp = await Cdp.connect(s.connectUrl);
    const targets = await cdp.send("Target.getTargets", {}, true);
    // deno-lint-ignore no-explicit-any
    let page = (targets?.targetInfos || []).find((t: any) => t.type === "page");
    if (!page) page = { targetId: (await cdp.send("Target.createTarget", { url: "about:blank" }, true)).targetId };
    const att = await cdp.send("Target.attachToTarget", { targetId: page.targetId, flatten: true }, true);
    cdp.sessionId = att.sessionId;
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    this.cdp = cdp;
  }

  private async eval<T = unknown>(expression: string): Promise<T> {
    const r = await this.cdp!.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r?.exceptionDetails) throw new Error("page script failed");
    return r?.result?.value as T;
  }

  private async goto(url: string) {
    const loaded = this.cdp!.waitFor("Page.loadEventFired", STEP_MS);
    const r = await this.cdp!.send("Page.navigate", { url });
    if (r?.errorText) throw new Error(`could not open page (${String(r.errorText).slice(0, 80)})`);
    await loaded;
    await sleep(500);
  }

  private async focus(selectorJs: string): Promise<boolean> {
    return !!(await this.eval<boolean>(`(() => { const el = (${selectorJs})(); if (!el) return false; el.focus(); if (el.select) el.select(); return document.activeElement === el; })()`));
  }

  private async key(key: string) {
    const map: Record<string, [string, number, string?]> = {
      Enter: ["Enter", 13, "\r"], Tab: ["Tab", 9], Escape: ["Escape", 27], Backspace: ["Backspace", 8],
      ArrowDown: ["ArrowDown", 40], ArrowUp: ["ArrowUp", 38],
    };
    const k = map[key];
    if (!k) throw new Error(`key not supported: ${key}`);
    const base = { key: k[0], code: k[0], windowsVirtualKeyCode: k[1], nativeVirtualKeyCode: k[1] };
    await this.cdp!.send("Input.dispatchKeyEvent", { type: "keyDown", ...base, ...(k[2] ? { text: k[2] } : {}) });
    await this.cdp!.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
  }

  async login(url: string, username: string, password: string): Promise<{ ok: boolean; error?: string; attempted?: boolean }> {
    if (!/^https:\/\//i.test(url)) return { ok: false, attempted: false, error: "login page must be https" };
    try {
      if (!this.cdp) await this.start(baseDomain(url));
      await this.goto(url);
    } catch (e) {
      return { ok: false, attempted: false, error: (e as Error).message };
    }
    const PW = `() => [...document.querySelectorAll('input[type=password]')].find(e => e.offsetParent !== null)`;
    const USER = `() => { const pw = (${PW})(); const all = [...document.querySelectorAll('input')].filter(e => e.offsetParent !== null && /^(text|email|tel|)$/i.test(e.type || ''));
      const named = all.find(e => /user|email|login/i.test((e.name || '') + ' ' + (e.id || '') + ' ' + (e.autocomplete || '')));
      if (named) return named; if (!pw) return all[0]; const before = all.filter(e => e.compareDocumentPosition(pw) & Node.DOCUMENT_POSITION_FOLLOWING); return before[before.length - 1] || all[0]; }`;
    if (!(await this.focus(USER))) return { ok: false, attempted: false, error: "could not find the user name box on the login page" };
    await this.cdp!.send("Input.insertText", { text: username });
    if (!(await this.focus(PW))) return { ok: false, attempted: false, error: "could not find the password box on the login page" };
    await this.cdp!.send("Input.insertText", { text: password });
    await this.key("Enter");
    // Wait for the page to move on: no visible password box any more.
    for (let i = 0; i < 15; i++) {
      await sleep(1000);
      let state: { pw: boolean; href: string; msg: string } | null = null;
      try {
        state = await this.eval(`(() => ({ pw: !!(${PW})(), href: location.href,
          msg: ([...document.querySelectorAll('[role=alert], .error, .alert, .validation-summary-errors, .text-danger, .field-validation-error')]
                 .map(e => e.innerText.trim()).filter(Boolean)[0] || '').slice(0, 160) }))()`);
      } catch { continue; } // page navigating
      if (state && !state.pw) return { ok: true };
      if (state && state.msg && i >= 2) return { ok: false, error: state.msg };
    }
    return { ok: false, error: "still on the login page after signing in" };
  }

  // A small, safe set of browser actions. Navigation stays on the MaidsCore domain.
  async run(member: string, input: Record<string, unknown>): Promise<{ content: unknown[]; isError?: boolean }> {
    if (!this.cdp || !this.domain) return { content: [{ type: "text", text: "Not logged in to MaidsCore yet." }], isError: true };
    const text = (t: string) => ({ content: [{ type: "text", text: t }] });
    try {
      switch (member) {
        case "navigate": {
          const u = new URL(String(input.url || ""), await this.eval<string>("location.href"));
          if (u.protocol !== "https:" || !(u.hostname === this.domain || u.hostname.endsWith(`.${this.domain}`))) {
            return { content: [{ type: "text", text: `Blocked: only ${this.domain} pages are allowed.` }], isError: true };
          }
          await this.goto(u.toString());
          return text(`Opened ${u.pathname}`);
        }
        case "read_page": {
          const t = await this.eval<string>(`document.title + "\\n\\n" + (document.body ? document.body.innerText : "")`);
          return text(String(t || "").slice(0, 20_000));
        }
        case "screenshot": {
          const r = await this.cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 60 });
          return { content: [{ type: "image", source: { type: "base64", media_type: "image/jpeg", data: r.data } }] };
        }
        case "left_click": {
          const [x, y] = (input.coordinate as number[]) || [];
          if (typeof x !== "number" || typeof y !== "number") return { content: [{ type: "text", text: "coordinate [x, y] needed" }], isError: true };
          for (const type of ["mousePressed", "mouseReleased"]) {
            await this.cdp.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
          }
          await sleep(500);
          return text(`Clicked ${x},${y}`);
        }
        case "type": {
          await this.cdp.send("Input.insertText", { text: String(input.text || "") });
          return text("Typed.");
        }
        case "key": {
          await this.key(String(input.key || input.text || ""));
          return text("Pressed.");
        }
        default:
          return { content: [{ type: "text", text: `Browser action "${member}" is not supported yet.` }], isError: true };
      }
    } catch (e) {
      return { content: [{ type: "text", text: (e as Error).message.slice(0, 200) }], isError: true };
    }
  }

  async close(): Promise<void> {
    try { this.cdp?.close(); } catch { /* */ }
    this.cdp = null;
    if (this.sessionId) {
      const id = this.sessionId;
      this.sessionId = null;
      const body: Record<string, unknown> = { status: "REQUEST_RELEASE" };
      if (this.projectId) body.projectId = this.projectId;
      try { await this.api(`/v1/sessions/${id}`, body); } catch (e) { console.error("[browserbase] release failed:", (e as Error).message); }
    }
  }
}
