import type { Locale } from "./types";
import type { TranslationDictionary } from "./dictionaries/fr";

/**
 * Dynamically imports only the requested locale dictionary on the client.
 */
export async function loadDictionary(locale: Locale): Promise<TranslationDictionary> {
  switch (locale) {
    case "ar": {
      const mod = await import("./dictionaries/ar");
      return mod.ar;
    }
    case "en": {
      const mod = await import("./dictionaries/en");
      return mod.en;
    }
    case "fr":
    default: {
      const mod = await import("./dictionaries/fr");
      return mod.fr;
    }
  }
}
