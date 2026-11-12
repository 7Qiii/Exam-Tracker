import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import test from "node:test";

// Exercise the actual inline bootstrap with a deterministic clock; no Vue download is needed.
const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const source = html.match(/<script id="app-launch-controller">([\s\S]*?)<\/script>/)?.[1];
assert.ok(source, "The launch controller must stay inline so it can handle an entry download failure.");

function start({ standalone = true, reduced = false, signature = null, storageBlocked = false, offline = false } = {}) {
  let now = 0;
  let sequence = 0;
  let reloads = 0;
  const timers = new Map();
  const listeners = new Map();
  const document = { activeElement: null };
  function element(id) {
    const attributes = new Map();
    const clicks = [];
    const classes = new Set();
    return {
      id, removed: false, inert: false, hidden: id === "launch-enter" || id === "launch-retry",
      textContent: id === "launch-signature" ? "稳住节奏，今天继续推进" : "",
      classList: { add: (name) => classes.add(name), contains: (name) => classes.has(name) },
      hasAttribute: (name) => attributes.has(name),
      setAttribute: (name, value) => attributes.set(name, value),
      removeAttribute: (name) => attributes.delete(name),
      remove() { this.removed = true; },
      focus() { document.activeElement = this; },
      contains(node) { return node === this || ["launch-enter", "launch-retry"].includes(node?.id); },
      addEventListener(type, callback) { assert.equal(type, "click"); clicks.push(callback); },
      click() { for (const callback of clicks) callback(); },
    };
  }
  const elements = Object.fromEntries(["app-launch", "app", "launch-status", "launch-signature",
    "launch-date", "launch-enter", "launch-retry", "main"].map((id) => [id, element(id)]));
  document.documentElement = element("html");
  if (standalone) document.documentElement.setAttribute("data-standalone", "");
  document.getElementById = (id) => elements[id];
  document.querySelector = (selector) => selector === "#app main" ? elements.main : null;
  document.addEventListener = (name, callback, options) => listeners.set(name, { callback, once: options?.once });
  document.removeEventListener = (name) => listeners.delete(name);
  const window = {
    matchMedia: () => ({ matches: reduced }),
    setTimeout(callback, delay) { const id = ++sequence; timers.set(id, { at: now + delay, callback }); return id; },
    clearTimeout: (id) => timers.delete(id),
    location: { reload: () => reloads++ },
  };
  vm.runInNewContext(source, {
    window, document, navigator: { onLine: !offline }, performance: { now: () => now },
    localStorage: { getItem() { if (storageBlocked) throw new Error("Storage denied"); return signature; } },
  });
  function advance(to) {
    while (true) {
      const next = [...timers].filter(([, timer]) => timer.at <= to).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      const [id, timer] = next;
      timers.delete(id);
      now = timer.at;
      timer.callback();
    }
    now = to;
  }
  function ready(failed = false) {
    const listener = listeners.get("score-record:launch-ready");
    if (!listener) return;
    if (listener.once) listeners.delete("score-record:launch-ready");
    listener.callback({ detail: { failed } });
  }
  return { ...elements, launch: elements["app-launch"], status: elements["launch-status"],
    enter: elements["launch-enter"], retry: elements["launch-retry"], document,
    advance, ready, timers, reloads: () => reloads };
}

test("ordinary Safari tabs skip the intro without disabling the page", () => {
  const page = start({ standalone: false });
  assert.ok(page.launch.removed);
  assert.equal(page.app.inert, false);
  assert.equal(page.document.documentElement.hasAttribute("data-launching"), false);
  assert.equal(page.timers.size, 0);
});

test("a fast cached launch stays readable for 2.6 seconds, then hands focus to the App", () => {
  const page = start();
  assert.ok(page.app.inert);
  assert.ok(page.document.documentElement.hasAttribute("data-launching"));
  assert.equal(page.document.activeElement, page.launch);
  page.advance(100);
  page.ready();
  assert.equal(page.enter.hidden, false);
  page.advance(2599);
  assert.equal(page.launch.classList.contains("is-leaving"), false);
  page.advance(2600);
  assert.ok(page.launch.classList.contains("is-leaving"));
  assert.ok(page.app.inert, "Do not allow taps through a fading overlay.");
  page.advance(2940);
  assert.ok(page.launch.removed);
  assert.equal(page.app.inert, false);
  assert.equal(page.app.hasAttribute("aria-busy"), false);
  assert.equal(page.document.documentElement.hasAttribute("data-launching"), false);
  assert.equal(page.document.activeElement, page.main);
  assert.equal(page.timers.size, 0);
});

test("slow loading is not dismissed before the actual App is ready", () => {
  const page = start();
  page.advance(5000);
  assert.equal(page.launch.removed, false);
  assert.equal(page.enter.hidden, true);
  page.ready();
  page.advance(5340);
  assert.ok(page.launch.removed);
});

test("reduced motion preserves reading time and removes the fade", () => {
  const page = start({ reduced: true });
  page.ready();
  page.advance(2599);
  assert.equal(page.launch.removed, false);
  page.advance(2600);
  assert.ok(page.launch.removed);
  assert.equal(page.launch.classList.contains("is-leaving"), false);
});

test("the ready button can skip the remaining intro and repeated taps are harmless", () => {
  const page = start();
  page.advance(250);
  page.ready();
  page.enter.focus();
  page.enter.click();
  page.enter.click();
  page.advance(590);
  assert.ok(page.launch.removed);
  assert.equal(page.document.activeElement, page.main);
  page.advance(9000);
  assert.equal(page.retry.hidden, true);
  assert.equal(page.timers.size, 0);
});

test("an entry download failure keeps meaningful content and offers reload after 8 seconds", () => {
  const page = start();
  page.advance(7999);
  assert.equal(page.retry.hidden, true);
  page.advance(8000);
  assert.equal(page.retry.hidden, false);
  assert.ok(page.launch.hasAttribute("data-slow"));
  assert.match(page.status.textContent, /加载时间较长/);
  assert.equal(page.launch.removed, false);
  assert.ok(page.app.inert);
  page.retry.click();
  assert.equal(page.reloads(), 1);
});

test("offline launch failure has an actionable offline message", () => {
  const page = start({ offline: true });
  page.advance(8000);
  assert.match(page.status.textContent, /当前离线.*联网后重试/);
  assert.equal(page.enter.hidden, true);
});

test("late readiness recovers from the retry state automatically", () => {
  const page = start();
  page.advance(10000);
  page.ready();
  assert.equal(page.retry.hidden, true);
  assert.equal(page.launch.hasAttribute("data-slow"), false);
  page.advance(10340);
  assert.ok(page.launch.removed);
});

test("an archive read failure opens recovery without claiming success", () => {
  const page = start();
  page.ready(true);
  assert.match(page.status.textContent, /档案读取遇到问题/);
  page.advance(2940);
  assert.ok(page.launch.removed);
});

test("personal signatures are plain text; blocked storage keeps the default", () => {
  const signature = '<img src=x onerror="alert(1)">';
  const page = start({ signature });
  assert.equal(page["launch-signature"].textContent, signature);
  assert.equal(start({ storageBlocked: true })["launch-signature"].textContent, "稳住节奏，今天继续推进");
  assert.equal(start({ signature: "   " })["launch-signature"].textContent, "稳住节奏，今天继续推进");
  assert.equal(start({ signature: "字".repeat(1000) })["launch-signature"].textContent.length, 64);
});
