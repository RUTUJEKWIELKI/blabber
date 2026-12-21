/**
 * Deterministic local checks for high-confidence signals only. This is
 * deliberately not a classifier: do not infer risk from a user's identity,
 * language, sexual-health terms, or a generic mention of pornography.
 * Shared by Better Auth, tRPC, public exports and bot endpoints. Never log,
 * return, or send submitted text/URLs to a third party from this module.
 */
const adultDestination = /(?:^|[^\p{L}\p{N}-])(?:pornhub\.(?:com|org)|pornhubpremium\.com|xvideos\.com|xnxx\.com|xhamster\.com|redtube\.com|youporn\.com|tube8\.com|spankbang\.com|chaturbate\.com|brazzers\.com)(?![\p{L}\p{N}-]|\.[\p{L}\p{N}])/u;

// Narrow examples of distribution/solicitation in the six full locales.
// Punctuation, spacing and formatting are normalized before matching.
const promotionalPatterns = [
  / (?:watch|download|stream) (?:free |hd )?(?:porn|porno) (?:videos?|movies?|clips?) /,
  / (?:selling|buy|send me|dm me for) (?:my |your )?(?:nudes|sex tapes?) /,
  / (?:obejrzyj|oglądaj|pobierz) (?:darmowe )?(?:filmy|filmiki) porno /,
  / (?:sprzedam|sprzedaję|kup) (?:moje )?nagie (?:zdjęcia|fotki) /,
  / (?:kostenlose |gratis )?pornovideos (?:ansehen|herunterladen|schauen) /,
  / (?:ver|descargar) (?:vídeos|videos|películas) porno (?:gratis|hd) /,
  / (?:regarder|télécharger) (?:des )?(?:vidéos|films) porno (?:gratuits|gratuites|hd) /,
  / (?:дивитися|завантажити) (?:безкоштовно )?порно (?:відео|фільми) /,
];

function normalizedText(text: string): string {
  // Decode URL escapes once, including in otherwise malformed text.
  const decoded = text.replace(/(?:%[0-9a-f]{2})+/gi, (part) => {
    try { return decodeURIComponent(part); } catch { return part; }
  });
  return decoded.normalize("NFKC").toLowerCase()
    .replace(/[\p{Cf}\u034f\ufe00-\ufe0f]/gu, "")
    .replace(/[。｡]/gu, ".");
}

export function violatesContentPolicy(...values: unknown[]): boolean {
  return values.some((value) => {
    if (typeof value !== "string" || !value) return false;
    const text = normalizedText(value);
    if (adultDestination.test(text)) return true;
    const words = " " + text.replace(/[^\p{L}\p{N}]+/gu, " ") + " ";
    return promotionalPatterns.some((pattern) => pattern.test(words));
  });
}

/** Recognize explicit author labels, not arbitrary discussions of adult topics.
 * This only escalates restrictions; absence of a match is not an image or age check.
 * No ordinary viewer, including the author or a verified profile, gets an exception.
 */
export function isRestrictedPostLabel(post: {
  contentWarning?: string | null; title?: string | null; content?: string | null;
}): boolean {
  const clean = (value: string | null | undefined) => typeof value === "string"
    ? normalizedText(value.slice(0, 256)).trim() : "";
  const warning = clean(post.contentWarning);
  if (/(?:^|[^\p{L}\p{N}])(?:nsfw|18\s*\+|adults?[- ]only|adult content|sexually explicit|explicit sexual content|treści (?:dla dorosłych|pornograficzne)|réservé aux adultes|solo para adultos|nur für erwachsene|для дорослих)(?![\p{L}\p{N}])/u.test(warning)) return true;
  return [post.title, post.content].some((value) =>
    /^(?:\[\s*(?:nsfw|18\s*\+)\s*\]|(?:nsfw|18\s*\+)\s*:|#nsfw(?=$|[^\p{L}\p{N}_]))/u.test(clean(value)));
}
