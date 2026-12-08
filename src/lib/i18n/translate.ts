import type { TranslationDictionary } from "./dictionaries/fr";

/**
 * Nested key lookup with parameter interpolation.
 * Kept separate from dictionaries/index.ts so client components do not
 * statically bundle all locale dictionaries.
 */
export function translateKey(
  dict: TranslationDictionary,
  path: string,
  params?: Record<string, string | number>,
  fallbackDict?: TranslationDictionary,
): string {
  const parts = path.split(".");
  let current: unknown = dict;

  for (const part of parts) {
    if (current && typeof current === "object" && part in current) {
      current = (current as Record<string, unknown>)[part];
    } else if (fallbackDict) {
      let fallbackCurrent: unknown = fallbackDict;
      for (const fallbackPart of parts) {
        if (
          fallbackCurrent &&
          typeof fallbackCurrent === "object" &&
          fallbackPart in fallbackCurrent
        ) {
          fallbackCurrent = (fallbackCurrent as Record<string, unknown>)[fallbackPart];
        } else {
          return path;
        }
      }
      current = fallbackCurrent;
      break;
    } else {
      return path;
    }
  }

  if (typeof current !== "string") {
    return path;
  }

  let result = current;
  if (params) {
    for (const [key, val] of Object.entries(params)) {
      result = result.replace(new RegExp(`\\{${key}\\}`, "g"), String(val));
    }
  }

  return result;
}
