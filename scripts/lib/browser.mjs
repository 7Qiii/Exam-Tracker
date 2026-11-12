import { existsSync } from "node:fs";
import { chromium } from "playwright";

export { chromium };

export function findBrowser() {
  const configured = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  if (configured) {
    if (!existsSync(configured)) throw new Error("PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH 指向的浏览器不存在");
    return configured;
  }
  // 优先使用锁定版本的浏览器，也允许本机复用 Chrome / Chromium / Edge。
  const candidates = [
    chromium.executablePath(),
    "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Microsoft/Edge/Application/msedge.exe"
  ];
  const found = candidates.find(existsSync);
  if (!found) throw new Error("未找到浏览器。请运行 npx playwright install chromium，或设置 PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH。");
  return found;
}
