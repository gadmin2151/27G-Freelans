// Keep the large Swagger bundle outside the panel's startup path.
import { copyFile, mkdir } from "node:fs/promises";
import { getAbsoluteFSPath } from "swagger-ui-dist";

const dir = "dist/swagger";
await mkdir(dir, { recursive: true });
for (const name of ["swagger-ui-bundle.js", "swagger-ui.css", "LICENSE", "NOTICE", "swagger-ui-bundle.js.LICENSE.txt"]) {
	await copyFile(`${getAbsoluteFSPath()}/${name}`, `${dir}/${name}`);
}
await copyFile("src/swagger-init.js", `${dir}/init.js`);
await copyFile("src/logo.svg", `${dir}/logo.svg`);
