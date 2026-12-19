import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { $ } from "bun";

const root = path.resolve(import.meta.dir, "..");
const revision = process.argv[2] ?? "HEAD";
const commit = (await $`git rev-parse --verify --end-of-options ${revision}^{commit}`.cwd(root).text()).trim();
const temp = await mkdtemp(path.join(os.tmpdir(), "ah-git-plugin-build-"));
const checkout = path.join(temp, "checkout");
const archive = path.join(temp, "plugin.tar");

try {
  console.log(`Checking BB Git plugin build at ${commit}`);
  await mkdir(checkout);
  await $`git archive --format=tar --output=${archive} ${commit}`.cwd(root);
  await $`tar -xf ${archive} -C ${checkout}`;
  // Match BB's managed Git installer. Do not export resources or activate the plugin.
  await $`npm install --omit=dev --omit=optional --ignore-scripts`.cwd(checkout);
  await $`bb plugin build .`.cwd(checkout);
} finally {
  await rm(temp, { recursive: true, force: true });
}
