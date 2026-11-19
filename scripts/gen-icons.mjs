/** All platform icons derive from the same editable book mark. */
import { readFile, writeFile } from "node:fs/promises";
import { Resvg } from "@resvg/resvg-js";

const directory = new URL("../public/", import.meta.url);
const source = await readFile(new URL("icon.svg", directory), "utf8");
const square = source.replace('rx="96"', 'rx="0"');
for (const [file, size, artwork] of [
  ["apple-touch-icon.png", 180, square],
  ["icon-192.png", 192, source],
  ["icon-512.png", 512, source],
  ["icon-maskable-512.png", 512, square]
]) {
  const png = new Resvg(artwork, { fitTo: { mode: "width", value: size } }).render().asPng();
  await writeFile(new URL(file, directory), png);
  console.log(file, size);
}
