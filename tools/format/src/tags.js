// ###################
// Tag names the layout needs to know
// ###################

// bodies copied as written
export const PROTECTED = new Set(["pre", "textarea", "script", "style", "xmp", "listing", "plaintext"]);

// white space at the edges of these is ignored by browsers
export const BLOCK = new Set(["address", "article", "aside", "blockquote", "caption", "dd", "details", "div", "dl", "dt", "fieldset", "figcaption", "figure", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hgroup", "legend", "li", "main", "nav", "ol", "p", "section", "summary", "table", "tbody", "td", "tfoot", "th", "thead", "tr", "ul"]);

// text-level tags: a line may continue through them
export const INLINE = new Set(["a", "abbr", "b", "bdi", "bdo", "cite", "code", "data", "dfn", "em", "i", "kbd", "mark", "q", "s", "samp", "small", "span", "strong", "sub", "sup", "time", "u", "var"]);
