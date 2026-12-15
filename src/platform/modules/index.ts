import type { ModuleImpl } from "../types";
import { APPS } from "./apps";
import { CORE } from "./core";
import { GOOGLE } from "./google";
import { HTTP } from "./http";
import { SOCIAL } from "./social";
import { TCA } from "./tca";

/** Every module the platform can run, by Make's "app:Module" name. */
export const MODULES: Record<string, ModuleImpl | undefined> = { ...CORE, ...HTTP, ...GOOGLE, ...APPS, ...SOCIAL, ...TCA };
