// Locale registry + type-safe key generation. FR-9.1.
// All 22 scheduled Indian languages + 14 world languages; English first.
// RTL-safe for ar/ur/sd/ks.

export const LOCALES = [
  { code: 'en', name: 'English', nativeName: 'English', rtl: false },
  { code: 'hi', name: 'Hindi', nativeName: 'हिन्दी', rtl: false },
  { code: 'ta', name: 'Tamil', nativeName: 'தமிழ்', rtl: false },
  { code: 'te', name: 'Telugu', nativeName: 'తెలుగు', rtl: false },
  { code: 'bn', name: 'Bengali', nativeName: 'বাংলা', rtl: false },
  { code: 'mr', name: 'Marathi', nativeName: 'मराठी', rtl: false },
  { code: 'kn', name: 'Kannada', nativeName: 'ಕನ್ನಡ', rtl: false },
  { code: 'ml', name: 'Malayalam', nativeName: 'മലയാളം', rtl: false },
  { code: 'gu', name: 'Gujarati', nativeName: 'ગુજરાતી', rtl: false },
  { code: 'pa', name: 'Punjabi', nativeName: 'ਪੰਜਾਬੀ', rtl: false },
  { code: 'ur', name: 'Urdu', nativeName: 'اردو', rtl: true },
  { code: 'or', name: 'Odia', nativeName: 'ଓଡ଼ିଆ', rtl: false },
  { code: 'sa', name: 'Sanskrit', nativeName: 'संस्कृतम्', rtl: false },
  { code: 'as', name: 'Assamese', nativeName: 'অসমীয়া', rtl: false },
  { code: 'doi', name: 'Dogri', nativeName: 'डोगरी', rtl: false },
  { code: 'ks', name: 'Kashmiri', nativeName: 'کٲشُر', rtl: true },
  { code: 'kok', name: 'Konkani', nativeName: 'कोंकणी', rtl: false },
  { code: 'mai', name: 'Maithili', nativeName: 'मैथिली', rtl: false },
  { code: 'mni', name: 'Manipuri', nativeName: 'মণিপুরী', rtl: false },
  { code: 'ne', name: 'Nepali', nativeName: 'नेपाली', rtl: false },
  { code: 'sat', name: 'Santali', nativeName: 'ᱥᱟᱱᱛᱟᱲᱤ', rtl: false },
  { code: 'sd', name: 'Sindhi', nativeName: 'سنڌي', rtl: true },
  { code: 'brx', name: 'Bodo', nativeName: 'बरʼ', rtl: false },
  { code: 'es', name: 'Spanish', nativeName: 'Español', rtl: false },
  { code: 'fr', name: 'French', nativeName: 'Français', rtl: false },
  { code: 'de', name: 'German', nativeName: 'Deutsch', rtl: false },
  { code: 'pt', name: 'Portuguese', nativeName: 'Português', rtl: false },
  { code: 'ar', name: 'Arabic', nativeName: 'العربية', rtl: true },
  { code: 'ja', name: 'Japanese', nativeName: '日本語', rtl: false },
  { code: 'zh', name: 'Chinese', nativeName: '中文', rtl: false },
  { code: 'ru', name: 'Russian', nativeName: 'Русский', rtl: false },
  { code: 'ko', name: 'Korean', nativeName: '한국어', rtl: false },
  { code: 'id', name: 'Indonesian', nativeName: 'Bahasa Indonesia', rtl: false },
  { code: 'tr', name: 'Turkish', nativeName: 'Türkçe', rtl: false },
  { code: 'vi', name: 'Vietnamese', nativeName: 'Tiếng Việt', rtl: false },
  { code: 'it', name: 'Italian', nativeName: 'Italiano', rtl: false },
] as const;

export type LocaleCode = (typeof LOCALES)[number]['code'];

export function isRtl(locale: string): boolean {
  return LOCALES.find(l => l.code === locale)?.rtl ?? false;
}

export function localeExists(locale: string): locale is LocaleCode {
  return LOCALES.some(l => l.code === locale);
}

import en from './en.json';
import hi from './hi.json';
import ta from './ta.json';
import te from './te.json';
import bn from './bn.json';
import mr from './mr.json';
import kn from './kn.json';
import ml from './ml.json';
import gu from './gu.json';
import pa from './pa.json';
import ur from './ur.json';
import or from './or.json';
import sa from './sa.json';
import asLocale from './as.json';
import doi from './doi.json';
import ks from './ks.json';
import kok from './kok.json';
import mai from './mai.json';
import mni from './mni.json';
import ne from './ne.json';
import sat from './sat.json';
import sd from './sd.json';
import brx from './brx.json';
import es from './es.json';
import fr from './fr.json';
import de from './de.json';
import pt from './pt.json';
import ar from './ar.json';
import ja from './ja.json';
import zh from './zh.json';
import ru from './ru.json';
import ko from './ko.json';
import id from './id.json';
import tr from './tr.json';
import vi from './vi.json';
import it from './it.json';

/** All 36 locales ship with real content (FR-9.1). */
export const AVAILABLE_LOCALES: LocaleCode[] = ['en','hi','ta','te','bn','mr','kn','ml','gu','pa','ur','or','sa','as','doi','ks','kok','mai','mni','ne','sat','sd','brx','es','fr','de','pt','ar','ja','zh','ru','ko','id','tr','vi','it'];

export const translations: Record<string, typeof en> = { en, hi, ta, te, bn, mr, kn, ml, gu, pa, ur, or, sa, as: asLocale, doi, ks, kok, mai, mni, ne, sat, sd, brx, es, fr, de, pt, ar, ja, zh, ru, ko, id, tr, vi, it };