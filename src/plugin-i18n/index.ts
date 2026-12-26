/**
 * Text for plugins in the languages Zam can be shown in. Zam sets
 * <html lang> to the language picked in its settings and reloads when it
 * changes, so a plugin looks it up once.
 *
 * Plugins that are a single hand-written main.js carry a copy of translator()
 * (they can't import); keep the copies in step with this one.
 */

/** Zam's languages (LOCALES in its src/lib/i18n/manifest.ts). */
export const LANGUAGES = [
    "aii",
    "de",
    "en",
    "es",
    "fr",
    "ja",
    "pt",
    "ru",
    "uk",
    "zh",
] as const;
export type Language = (typeof LANGUAGES)[number];

/** Text with {placeholders}, or one text per plural category of `count`. */
export type Message = string | Partial<Record<Intl.LDMLPluralRule, string>>;
export type Messages = Record<string, Message>;
export type Catalogues<M extends Messages> = { en: M } & Record<
    Exclude<Language, "en">,
    Record<keyof M, Message>
>;
export type Params = Record<string, string | number>;

/** Language whose plural rules to use: Intl has none for Suret. */
export const pluralLanguage = (language: string) =>
    language === "aii" ? "en" : language;

export function translator<M extends Messages>(
    catalogues: Catalogues<M>,
    tag = globalThis.document?.documentElement.lang ?? "",
) {
    const base = tag.toLowerCase().split("-")[0];
    const language = (Object.hasOwn(catalogues, base) ? base : "en") as Language;
    const plurals = new Intl.PluralRules(pluralLanguage(language));
    return (key: keyof M & string, params: Params = {}): string => {
        const message: Message = catalogues[language][key] ?? catalogues.en[key];
        const text =
            typeof message === "string"
                ? message
                : (message[plurals.select(Number(params.count))] ??
                  message.other ??
                  "");
        return text.replace(/\{(\w+)\}/g, (whole, name) =>
            name in params ? String(params[name]) : whole,
        );
    };
}
