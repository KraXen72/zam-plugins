/** Zam sets <html lang> to the language picked in its settings. */
export const tr = (en, es) => (/^es\b/i.test(document.documentElement.lang) ? es : en);
