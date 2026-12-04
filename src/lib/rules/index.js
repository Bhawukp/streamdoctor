import { hlsRules } from "./hls.js";
import { dashRules } from "./dash.js";
import { commonRules } from "./common.js";
import { drmRules } from "./drm.js";

export { runRules, scoreFindings, CATEGORIES, SPECS, SEVERITY_ORDER } from "./engine.js";

export const ALL_RULES = [...hlsRules, ...dashRules, ...commonRules, ...drmRules];
