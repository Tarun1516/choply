// Display list for the language switcher (settings/language) and the
// first-run chooser.
//
// Order is product policy, not alphabetical:
//   1. English  — the default and the source locale
//   2. Tamizh   — the product's home language (spelled the way its speakers
//                 spell it in English, not "Tamil")
//   3. every other locale that ships content
//   4. Hindi and Telugu — last, per the product owner's request
//
// RTL flags for Arabic, Urdu, Sindhi, Kashmiri.
export interface LanguageOption {
  code: string;
  /** English name of the language. */
  label: string;
  /** Name in the language's own script — what the picker renders. */
  nativeLabel: string;
  hasContent: boolean;
  rtl?: boolean;
}

/** English first, Tamizh second. */
const LEADING = ['en', 'ta'] as const;
/** These two always sit at the end of the list. */
const TRAILING = ['hi', 'te'] as const;

const ALL: LanguageOption[] = [
  { code: 'en', label: 'English', nativeLabel: 'English', hasContent: true },
  { code: 'ta', label: 'Tamizh', nativeLabel: 'தமிழ்', hasContent: true },
  { code: 'bn', label: 'Bengali', nativeLabel: 'বাংলা', hasContent: true },
  { code: 'mr', label: 'Marathi', nativeLabel: 'मराठी', hasContent: true },
  { code: 'kn', label: 'Kannada', nativeLabel: 'ಕನ್ನಡ', hasContent: true },
  { code: 'ml', label: 'Malayalam', nativeLabel: 'മലയാളം', hasContent: true },
  { code: 'gu', label: 'Gujarati', nativeLabel: 'ગુજરાતી', hasContent: true },
  { code: 'pa', label: 'Punjabi', nativeLabel: 'ਪੰਜਾਬੀ', hasContent: true },
  { code: 'ur', label: 'Urdu', nativeLabel: 'اردو', hasContent: true, rtl: true },
  { code: 'or', label: 'Odia', nativeLabel: 'ଓଡ଼ିଆ', hasContent: true },
  { code: 'sa', label: 'Sanskrit', nativeLabel: 'संस्कृतम्', hasContent: true },
  { code: 'as', label: 'Assamese', nativeLabel: 'অসমীয়া', hasContent: true },
  { code: 'doi', label: 'Dogri', nativeLabel: 'डोगरी', hasContent: true },
  { code: 'ks', label: 'Kashmiri', nativeLabel: 'کٲشُر', hasContent: true, rtl: true },
  { code: 'kok', label: 'Konkani', nativeLabel: 'कोंकणी', hasContent: true },
  { code: 'mai', label: 'Maithili', nativeLabel: 'मैथिली', hasContent: true },
  { code: 'mni', label: 'Manipuri', nativeLabel: 'মণিপুরী', hasContent: true },
  { code: 'ne', label: 'Nepali', nativeLabel: 'नेपाली', hasContent: true },
  { code: 'sat', label: 'Santali', nativeLabel: 'ᱥᱟᱱᱛᱟᱲᱤ', hasContent: true },
  { code: 'sd', label: 'Sindhi', nativeLabel: 'سنڌي', hasContent: true, rtl: true },
  { code: 'brx', label: 'Bodo', nativeLabel: 'बरʼ', hasContent: true },
  { code: 'es', label: 'Spanish', nativeLabel: 'Español', hasContent: true },
  { code: 'fr', label: 'French', nativeLabel: 'Français', hasContent: true },
  { code: 'de', label: 'German', nativeLabel: 'Deutsch', hasContent: true },
  { code: 'pt', label: 'Portuguese', nativeLabel: 'Português', hasContent: true },
  { code: 'ar', label: 'Arabic', nativeLabel: 'العربية', hasContent: true, rtl: true },
  { code: 'ja', label: 'Japanese', nativeLabel: '日本語', hasContent: true },
  { code: 'zh', label: 'Chinese', nativeLabel: '中文', hasContent: true },
  { code: 'ru', label: 'Russian', nativeLabel: 'Русский', hasContent: true },
  { code: 'ko', label: 'Korean', nativeLabel: '한국어', hasContent: true },
  { code: 'id', label: 'Indonesian', nativeLabel: 'Bahasa Indonesia', hasContent: true },
  { code: 'tr', label: 'Turkish', nativeLabel: 'Türkçe', hasContent: true },
  { code: 'vi', label: 'Vietnamese', nativeLabel: 'Tiếng Việt', hasContent: true },
  { code: 'it', label: 'Italian', nativeLabel: 'Italiano', hasContent: true },
  { code: 'hi', label: 'Hindi', nativeLabel: 'हिन्दी', hasContent: true },
  { code: 'te', label: 'Telugu', nativeLabel: 'తెలుగు', hasContent: true },
];

function rank(code: string): number {
  const lead = (LEADING as readonly string[]).indexOf(code);
  if (lead !== -1) return lead;
  const tail = (TRAILING as readonly string[]).indexOf(code);
  if (tail !== -1) return LEADING.length + (ALL.length - TRAILING.length) + tail;
  return LEADING.length + ALL.findIndex((l) => l.code === code) - TRAILING.length;
}

/** The ordered picker list. `ALL` is already authored in picker order; the
 *  rank function is the machine-checkable statement of the rule above. */
export const SUPPORTED_LANGUAGES: LanguageOption[] = [...ALL].sort(
  (a, b) => rank(a.code) - rank(b.code),
);