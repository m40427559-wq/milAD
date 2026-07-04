const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

export function normalizeText(text) {
  return normalizeDigits(String(text || ''))
    .replace(/ك/g, 'ک')
    .replace(/ي/g, 'ی')
    .replace(/ۀ/g, 'ه')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/أ|إ/g, 'ا')
    .replace(/٫/g, '.')
    .replace(/٬|،/g, ',')
    .replace(/\u200c/g, '‌')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeDigits(text) {
  return String(text || '').replace(/[۰-۹٠-٩]/g, ch => {
    const persianIndex = PERSIAN_DIGITS.indexOf(ch);
    if (persianIndex !== -1) return String(persianIndex);
    const arabicIndex = ARABIC_DIGITS.indexOf(ch);
    if (arabicIndex !== -1) return String(arabicIndex);
    return ch;
  });
}

export function normalizeAccountText(text) {
  return normalizeDigits(String(text || ''))
    .replace(/ك/g, 'ک')
    .replace(/ي/g, 'ی')
    .replace(/\u200c/g, '‌')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeAccountAlias(text) {
  return normalizeAccountText(text)
    .toLowerCase()
    .replace(/[\s\u200c]+/g, '');
}
