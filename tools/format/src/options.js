// ###################
// Options: tabWidth, useTabs, printWidth, js, css (+ filepath from the API).
// Unknown keys and wrong types are errors that name the key.
// ###################

export class OptionsError extends Error {
	constructor(message) {
		super(message);
		this.name = "OptionsError";
	}
}

export const DEFAULTS = Object.freeze({ tabWidth: 2, useTabs: false, printWidth: 100, endTag: "keep", textLayout: "inline", textFill: false, blockTags: [], js: {}, css: {} });

const whole = (min, max) => (v) => Number.isInteger(v) && v >= min && v <= max;
const code = (v) => v === false || (v !== null && typeof v === "object" && !Array.isArray(v));

const RULES = {
	tabWidth: [whole(1, 16), "a whole number from 1 to 16"],
	useTabs: [(v) => typeof v === "boolean", "true or false"],
	printWidth: [whole(20, 1000), "a whole number from 20 to 1000"],
	endTag: [(v) => v === "keep" || v === "named" || v === "short", "\"keep\", \"named\" or \"short\""],
	textLayout: [(v) => v === "inline" || v === "block", "\"inline\" or \"block\""],
	textFill: [(v) => typeof v === "boolean", "true or false"],
	blockTags: [(v) => Array.isArray(v) && v.every((n) => typeof n === "string" && /^[A-Za-z0-9_$][A-Za-z0-9_$:.-]*$/.test(n)), "a list of tag names, like [\"Text\", \"Item\"]"],
	js: [code, "an object of Prettier options, or false"],
	css: [code, "an object of Prettier options, or false"]
};

// ###################
// `from` names where the options came from ("options", or a file path) for the message
// ###################
export function checkOptions(options, { from = "options", filepath = true } = {}) {
	if (options === null || typeof options !== "object" || Array.isArray(options)) throw new OptionsError(`${from}: must be an object`);
	for (const [key, value] of Object.entries(options)) {
		if (value === undefined) continue;
		if (key === "filepath" && filepath) {
			if (typeof value !== "string") throw new OptionsError(`${from}: filepath must be a string`);
			continue;
		}
		const rule = RULES[key];
		if (!rule) throw new OptionsError(`${from}: unknown option "${key}"`);
		if (!rule[0](value)) throw new OptionsError(`${from}: ${key} must be ${rule[1]}`);
	}
	return options;
}

// defaults, then each layer in order; undefined values are skipped
export function mergeOptions(...layers) {
	const out = { ...DEFAULTS };
	for (const layer of layers) {
		for (const [key, value] of Object.entries(layer ?? {})) if (value !== undefined) out[key] = value;
	}
	return out;
}
