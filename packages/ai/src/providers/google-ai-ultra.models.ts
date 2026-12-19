import data from "./data/google-ai-ultra.json" with { type: "json" };
import { flattenChatModelCatalog, flattenImageModelCatalog, flattenClassifierModelCatalog } from "../model-catalog.ts";
export const GOOGLE_AI_ULTRA_MODELS = flattenChatModelCatalog("google-ai-ultra", data);
export const GOOGLE_AI_ULTRA_IMAGE_MODELS = flattenImageModelCatalog("google-ai-ultra", data);
export const GOOGLE_AI_ULTRA_CLASSIFIER_MODELS = flattenClassifierModelCatalog("google-ai-ultra", data);
