// ###################
// ArcMoon's tests only; packages in tools/ run their own
// ###################
import { configDefaults, defineConfig } from "vitest/config";

// testTimeout: many tests start the CLI or a build, and 27 files run in parallel: a busy machine passes the default 5 s
export default defineConfig({
	test: { exclude: [...configDefaults.exclude, "tools/**"], testTimeout: 20000 }
});
