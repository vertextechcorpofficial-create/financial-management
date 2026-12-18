import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const source =
  '@import "../../../../../app/globals.css"; @source "../../"; @source "../../../../../components/ui";';
const result = await postcss([tailwind()]).process(source, {
  from: fileURLToPath(new URL("browser-input.css", import.meta.url)),
});
await writeFile(new URL("browser-dist/app.css", import.meta.url), result.css);
console.log("Compiled existing app design tokens and module Tailwind classes.");
