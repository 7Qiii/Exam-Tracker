/** Generate the static iOS frame that precedes the HTML launch animation. */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { Resvg } from "@resvg/resvg-js";

export const IPHONE_SCREENS = [
  { width: 320, height: 568, ratio: 2, note: "SE 1代 / 5s" },
  { width: 375, height: 667, ratio: 2, note: "SE 2/3代 / 8 / 7 / 6s" },
  { width: 375, height: 812, ratio: 3, note: "X / XS / 11 Pro / 12·13 mini" },
  { width: 390, height: 844, ratio: 3, note: "12 / 13 / 14" },
  { width: 393, height: 852, ratio: 3, note: "14 Pro / 15 / 15 Pro / 16" },
  { width: 402, height: 874, ratio: 3, note: "16 Pro" },
  { width: 414, height: 896, ratio: 2, note: "XR / 11" },
  { width: 414, height: 896, ratio: 3, note: "XS Max / 11 Pro Max" },
  { width: 428, height: 926, ratio: 3, note: "12·13 Pro Max / 14 Plus" },
  { width: 430, height: 932, ratio: 3, note: "14 Pro Max / 15 Plus / 15 Pro Max / 16 Plus" },
  { width: 440, height: 956, ratio: 3, note: "16 Pro Max" }
];

/**
 * iPad 各代的**竖屏**尺寸（CSS 点）。
 *
 * 这里就是「iPad 装了却看不到启动屏」的根因所在：上一版只列了 iPhone，
 * iPad 上没有任何一条 media 查询能匹配上 —— iOS 匹配不到就退回白屏，
 * 不报错、不提示，看起来就像「iPad 不支持启动屏」。其实支持，只是没给图。
 *
 * 两个和 iPhone 不一样的地方：
 *   1. **iPad 要区分横竖屏。** iPhone 的 device-width/height 恒定竖屏值，
 *      一条查询就够；iPad 能转，所以每种尺寸要 portrait / landscape 各一张。
 *   2. **横屏那一条的 device-width 仍然是竖屏值。** 这是最容易写错的地方：
 *      device-width/device-height 在 iOS 上**永远**是竖屏读数，不随旋转变化，
 *      变的只是当前 orientation 条件是否成立。所以横屏的 media 查询里
 *      宽高照写竖屏的 768×1024，只有**图片**要转成 2048×1536。
 *      写成 (device-width: 1024px) 的横屏查询永远不会匹配。
 */
export const IPAD_BASE = [
  { width: 768, height: 1024, ratio: 2, note: "iPad 9.7 / mini 1-5" },
  { width: 810, height: 1080, ratio: 2, note: "iPad 10.2" },
  { width: 820, height: 1180, ratio: 2, note: "iPad 10.9 / Air 4-5 / Air 11 M2" },
  { width: 834, height: 1112, ratio: 2, note: "iPad Pro 10.5" },
  { width: 834, height: 1194, ratio: 2, note: "iPad Pro 11" },
  { width: 1024, height: 1366, ratio: 2, note: "iPad Pro 12.9 / 13" },
  { width: 744, height: 1133, ratio: 2, note: "iPad mini 6" }
];

export const IPAD_SCREENS = IPAD_BASE.flatMap((screen) => [
  { ...screen, orientation: "portrait" },
  { ...screen, orientation: "landscape", note: `${screen.note} · 横屏` }
]);

/** iPhone 不用管方向（device-width 恒定竖屏），iPad 必须区分。 */
export const ALL_SCREENS = [
  ...IPHONE_SCREENS.map((screen) => ({ ...screen, orientation: null })),
  ...IPAD_SCREENS
];

/**
 * 图片的真实像素。
 * 横屏那张要把宽高对调 —— 但**只对图片**，media 查询里仍是竖屏读数。
 */
export const screenPixels = (screen) =>
  screen.orientation === "landscape"
    ? { w: screen.height * screen.ratio, h: screen.width * screen.ratio }
    : { w: screen.width * screen.ratio, h: screen.height * screen.ratio };

export const splashPixels = (screen) => {
  const { w, h } = screenPixels(screen);
  return `${w}x${h}`;
};
export const splashPath = (mode, screen) => `/splash/${mode}/${splashPixels(screen)}.png`;

/**
 * iOS 匹配启动图用的 media 查询，必须和图片的真实像素完全对应。
 * 深色那一条在设备条件前再加一个 prefers-color-scheme 条件。
 * 带方向的那一条（iPad）在最后追加 orientation 条件。
 */
export const splashMedia = (screen, mode) => {
  const parts = [
    `(device-width: ${screen.width}px)`,
    `(device-height: ${screen.height}px)`,
    `(-webkit-device-pixel-ratio: ${screen.ratio})`
  ];
  if (screen.orientation) parts.push(`(orientation: ${screen.orientation})`);
  const device = parts.join(" and ");
  return mode === "dark" ? `(prefers-color-scheme: dark) and ${device}` : device;
};

const output = new URL("../public/splash/", import.meta.url);
const source = await readFile(new URL("../public/icon.svg", import.meta.url), "utf8");
const colors = { light: "#f5f7f3", dark: "#101a18" };
for (const [mode, color] of Object.entries(colors)) {
  await mkdir(new URL(mode + "/", output), { recursive: true });
  for (const screen of ALL_SCREENS) {
    const { w, h } = screenPixels(screen);
    // HTML uses the same icon size and centre line in CSS pixels.
    const size = 76 * screen.ratio;
    const left = (w - size) / 2;
    const top = h / 2 - 100 * screen.ratio;
    const mark = source.replace("<svg ", `<svg x="${left}" y="${top}" width="${size}" height="${size}" `);
    const artwork = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
      <rect width="100%" height="100%" fill="${color}"/>${mark}</svg>`;
    await writeFile(new URL(`${mode}/${w}x${h}.png`, output), new Resvg(artwork).render().asPng());
  }
}
const screens = ALL_SCREENS.map((screen) => ({
  pixels: splashPixels(screen), light: splashPath("light", screen), dark: splashPath("dark", screen),
  media: splashMedia(screen, "light"), mediaDark: splashMedia(screen, "dark"), note: screen.note
}));
await writeFile(new URL("screens.json", output), JSON.stringify({ colors, screens }, null, 2) + "\n");
console.log(`${screens.length * 2} iOS launch images`);
