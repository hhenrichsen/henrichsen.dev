import { copyFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** The suite asserts the deployed cache rules, so it reads the deployed file. */
export default function setup(): void {
  copyFileSync(
    fileURLToPath(new URL("../../../site/public/_headers", import.meta.url)),
    fileURLToPath(new URL("../fixtures/assets/_headers", import.meta.url)),
  );
}
