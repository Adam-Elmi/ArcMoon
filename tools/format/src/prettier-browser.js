// ###################
// Prettier for the browser build (dist/browser.js): the standalone build has no JS or CSS support
// until it is given plugins, so they are added here. Only used by scripts/build.js
// ###################

import * as prettier from "prettier/standalone";
import * as babel from "prettier/plugins/babel";
import * as estree from "prettier/plugins/estree";
import * as postcss from "prettier/plugins/postcss";

const plugins = [babel, estree, postcss];

export const format = (code, options) => prettier.format(code, { ...options, plugins });
