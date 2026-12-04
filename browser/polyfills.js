// ###################
// node: modules in the browser: polyfills and virtual node:fs
// ###################

import * as pathe from "pathe";
import * as events from "events";
import { Buffer } from "buffer";

// ###################
// What a stand-in can't do says so, in the same place Node would have done it (B31).
// Every Node name exists, so `import { writeFileSync } from "fs"` links and fails when called
// ###################
const notAvailable = (what, have) =>
	function () {
		throw new Error(`${what} is not available in the browser${have ? ` (${have})` : ""}`);
	};

const FS_NAMES = "access accessSync appendFile appendFileSync chmod chmodSync chown chownSync close closeSync copyFile copyFileSync cp cpSync createReadStream createWriteStream exists fchmod fchmodSync fchown fchownSync fdatasync fdatasyncSync fstat fstatSync fsync fsyncSync ftruncate ftruncateSync futimes futimesSync glob globSync lchmod lchown lchownSync link linkSync lstat lstatSync lutimes lutimesSync mkdir mkdirSync mkdtemp mkdtempSync open openSync opendir opendirSync read readSync readdir readdirSync readFile readFileSync readlink readlinkSync readv readvSync realpath realpathSync rename renameSync rm rmSync rmdir rmdirSync stat statSync statfs statfsSync symlink symlinkSync truncate truncateSync unlink unlinkSync unwatchFile utimes utimesSync watch watchFile write writeFile writeFileSync writeSync writev writevSync".split(" ");
const FS_PROMISE_NAMES = "access appendFile chmod chown copyFile cp glob lchmod lchown link lstat lutimes mkdir mkdtemp open opendir readdir readFile readlink realpath rename rm rmdir stat statfs symlink truncate unlink utimes watch writeFile".split(" ");
const FS_HAVE = "only readFileSync, existsSync, and promises.readFile and promises.access exist, reading the virtual files";

const withMissing = (names, have, prefix) => {
	const out = {};
	for (const n of names) out[n] = notAvailable(`${prefix}${n}`, have);
	return out;
};

// ###################
// node:path. Like Node: the module is the posix path, `path.posix` is itself, and `path.win32`
// has the Windows separators but its functions say they aren't available (pathe has no
// Windows rules; answering with posix ones would be wrong without a sign)
// ###################
const pathFor = () => {
	const { default: _d, posix: _p, win32: _w, normalizeString: _n, ...functions } = pathe;
	const posix = { ...functions, sep: "/", delimiter: ":" };
	const win32 = { sep: "\\", delimiter: ";" };
	for (const name of Object.keys(functions)) {
		if (typeof functions[name] === "function") win32[name] = notAvailable(`path.win32.${name}`, "use path.posix");
	}
	posix.posix = posix;
	posix.win32 = win32;
	win32.posix = posix;
	win32.win32 = win32;
	return posix;
};

// ###################
// node:url: file URLs the way Node reads and writes them
// ###################
const urlFor = (path) => {
	const fileURLToPath = (value) => {
		const url = typeof value === "string" ? new URL(value) : value;
		if (url.protocol !== "file:") throw new TypeError("The URL must be of scheme file");
		if (url.hostname !== "") throw new TypeError("File URL host must be \"localhost\" or empty");
		return decodeURIComponent(url.pathname);
	};
	const pathToFileURL = (value) => {
		const url = new URL("file://");
		url.pathname = path.resolve("/", String(value));
		return url;
	};
	const missing = Object.fromEntries(["parse", "resolve", "resolveObject", "format", "domainToASCII", "domainToUnicode", "urlToHttpOptions"].map((n) => [n, notAvailable(`url.${n}`, "use new URL()")]));
	return { URL, URLSearchParams, fileURLToPath, pathToFileURL, ...missing };
};

// ###################
// Paths in node:fs are read from the virtual root
// ###################
const fsFor = (host) => {
	const at = (path) => pathe.resolve("/", String(path));
	const out = (text, encoding) => (encoding ? text : Buffer.from(text));
	const enc = (options) => (typeof options === "string" ? options : options?.encoding);

	const promises = {
		...withMissing(FS_PROMISE_NAMES, FS_HAVE, "fs.promises."),
		readFile: async (path, options) => out(await host.readFile(at(path)), enc(options)),
		access: async (path) => {
			await host.readFile(at(path));
		}
	};
	return {
		...withMissing(FS_NAMES, FS_HAVE, "fs."),
		promises,
		readFileSync: (path, options) => out(host.readFileSync(at(path)), enc(options)),
		existsSync: (path) => host.exists(at(path))
	};
};

// ###################
// Put the modules where generated code can reach them
// ###################
const OURS = Symbol("arcmoon process");

export function installNode(host, env = {}) {
	const fs = fsFor(host);
	const path = pathFor();
	const url = urlFor(path);
	globalThis.__arcmNode = {
		path: { ...path, default: path },
		events: { ...events, default: events.default ?? events },
		buffer: { Buffer, default: { Buffer } },
		url: { ...url, default: url },
		fs: { ...fs, default: fs },
		"fs/promises": { ...fs.promises, default: fs.promises }
	};
	// ###################
	// process.env only has the values passed in, set fresh for each compile so one page's
	// env never leaks into the next; Node's real process (tests) is left alone
	// ###################
	if (typeof globalThis.process === "undefined") globalThis.process = { env: {}, [OURS]: true };
	if (globalThis.process[OURS]) globalThis.process.env = { ...env };
}
