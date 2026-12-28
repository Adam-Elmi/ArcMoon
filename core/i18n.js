// ###################
// Translation helpers that run anywhere (no files, no DOM): the shape of a dictionary, and the
// direction a language is written in
// ###################

// { nav: { books: "Books" } } -> { "nav.books": "Books" }. Returns the problems it finds as texts
export const flatten = (object, problems, prefix = "") => {
	const out = {};
	for (const [key, value] of Object.entries(object)) {
		const name = prefix ? `${prefix}.${key}` : key;
		if (!key) problems.push(`${prefix || "the top"} has a key with no name`);
		else if (typeof value === "string") {
			if (name in out) problems.push(`"${name}" is written twice`);
			out[name] = value;
		} else if (value !== null && typeof value === "object" && !Array.isArray(value)) {
			for (const [inner, text] of Object.entries(flatten(value, problems, name))) {
				if (inner in out) problems.push(`"${inner}" is written twice`);
				out[inner] = text;
			}
		} else problems.push(`"${name}" must be text (or an object of texts), got ${Array.isArray(value) ? "a list" : value === null ? "null" : typeof value}`);
	}
	return out;
};

// ###################
// rtl or ltr. The browser knows (Intl.Locale); the list is for a runtime that does not
// ###################
const RTL = new Set(["ar", "ara", "he", "heb", "fa", "fas", "per", "ur", "urd", "ps", "pus", "sd", "snd", "yi", "yid", "ug", "uig", "dv", "div", "ckb"]);
export const direction = (code) => {
	try {
		const locale = new Intl.Locale(code);
		const info = locale.getTextInfo?.() ?? locale.textInfo;
		if (info?.direction) return info.direction;
	} catch {}
	return RTL.has(String(code).toLowerCase().split("-")[0]) ? "rtl" : "ltr";
};

export const CODE_RE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;
