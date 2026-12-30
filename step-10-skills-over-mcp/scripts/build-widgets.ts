// npm run build:widgets: builds every widget in widgets/ into widgets/dist/<name>/index.html.
// It runs before deploy, dev, typecheck and test (see package.json), because the Worker imports
// those files as text at build time (src/widgets.ts) and serves them as ui:// resources.
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { build } from "vite-plus";

const NOT_WIDGETS = new Set(["dist", "shared"]);
const widgets = readdirSync("widgets").filter((name) => !NOT_WIDGETS.has(name) && statSync(join("widgets", name)).isDirectory());

for (const name of widgets) {
  process.env.WIDGET = name; // read by vite.widgets.config.ts
  await build({ configFile: "vite.widgets.config.ts", logLevel: "warn" });
  console.log(`Built widget: ${name}`);
}
