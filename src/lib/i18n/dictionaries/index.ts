import { fr, type TranslationDictionary } from "./fr";
import { en } from "./en";
import { ar } from "./ar";
import type { Locale } from "../types";
import { translateKey as translateKeyBase } from "../translate";

export { fr, en, ar };
export type { TranslationDictionary };

export const DICTIONARIES: Record<Locale, TranslationDictionary> = {
  fr,
  en,
  ar,
};

export function getDictionary(locale: Locale): TranslationDictionary {
  return DICTIONARIES[locale] ?? DICTIONARIES.fr;
}

/**
 * Nested key lookup with parameter interpolation (with French fallback).
 */
export function translateKey(
  dict: TranslationDictionary,
  path: string,
  params?: Record<string, string | number>,
): string {
  return translateKeyBase(dict, path, params, DICTIONARIES.fr);
}
