/**
 * Client & server safe Chat message validation:
 * - Max 500 Unicode grapheme clusters (emojis count accurately as 1 user-perceived char).
 * - Rejects empty / whitespace-only messages.
 * - Rejects all external URLs (http://, https://, www., and recognizable bare domains).
 */

export const MAX_CHAT_MESSAGE_GRAPHEMES = 500;
export const MAX_CHAT_NUMERIC_DIGITS = 3;
export const PHONE_NUMBER_OR_DIGITS_ERROR =
  "Sending phone numbers is not allowed. Messages can contain a maximum of 3 digits.";

export function countNumericDigits(text: string): number {
  if (!text) return 0;
  const normalized = text.normalize("NFKC");
  const matches = normalized.match(/\p{Nd}/gu);
  return matches ? matches.length : 0;
}

export function exceedsMaxDigits(text: string): boolean {
  return countNumericDigits(text) > MAX_CHAT_NUMERIC_DIGITS;
}

const graphemeSegmenter =
  typeof Intl !== "undefined" && "Segmenter" in Intl
    ? new Intl.Segmenter("fr", { granularity: "grapheme" })
    : null;

export function countGraphemes(text: string): number {
  if (!text) return 0;
  if (graphemeSegmenter) {
    let count = 0;
    for (const _ of graphemeSegmenter.segment(text)) {
      void _;
      count += 1;
    }
    return count;
  }
  return Array.from(text).length;
}

const PROTOCOL_OR_WWW_URL_REGEX = /(?:https?:\/\/|www\.)\S+/i;
const BARE_DOMAIN_URL_REGEX =
  /(?:^|[\s(])(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:com|net|org|io|co|tn|fr|ma|dz|app|dev|ai|me|tv|gg|ly|be|info|biz|shop|store|online|site|xyz|link|click)(?:\/[^\s]*)?(?=$|[\s),.!?;:])/i;

export function containsExternalUrl(text: string): boolean {
  if (!text) return false;
  return PROTOCOL_OR_WWW_URL_REGEX.test(text) || BARE_DOMAIN_URL_REGEX.test(text);
}

export function validateChatMessageContent(
  rawContent: string,
): { ok: true; content: string; graphemes: number } | { ok: false; error: string } {
  const trimmed = rawContent.trim();
  if (!trimmed) {
    return { ok: false, error: "Le message ne peut pas être vide." };
  }

  const graphemes = countGraphemes(rawContent);
  if (graphemes > MAX_CHAT_MESSAGE_GRAPHEMES) {
    return {
      ok: false,
      error: `Le message dépasse la limite de ${MAX_CHAT_MESSAGE_GRAPHEMES} caractères (${graphemes}/${MAX_CHAT_MESSAGE_GRAPHEMES}).`,
    };
  }

  if (containsExternalUrl(rawContent)) {
    return {
      ok: false,
      error: "Les liens externes (URL) sont interdits dans le chat.",
    };
  }

  if (exceedsMaxDigits(rawContent)) {
    return {
      ok: false,
      error: PHONE_NUMBER_OR_DIGITS_ERROR,
    };
  }

  return { ok: true, content: trimmed, graphemes };
}
