import { geminiProviderPlugin } from "./gemini/index.js";
import {
  openAICompatibleProviderPlugin,
  openAIProviderPlugin,
  openCodeProviderPlugin,
  openRouterProviderPlugin,
} from "./compatible.js";
import type { MikiProviderPlugin } from "../sdk/index.js";

/**
 * Provider ownership lives below this directory. This index is the only
 * built-in registration list; shared runtime code consumes the plugin SDK.
 */
export { geminiProviderPlugin } from "./gemini/index.js";
export {
  openAICompatibleProviderPlugin,
  openAIProviderPlugin,
  openCodeProviderPlugin,
  openRouterProviderPlugin,
} from "./compatible.js";

export const builtinProviderPlugins: MikiProviderPlugin[] = [
  geminiProviderPlugin,
  openAIProviderPlugin,
  openAICompatibleProviderPlugin,
  openRouterProviderPlugin,
  openCodeProviderPlugin,
];
