// Tamizh literal table.
//
// The app has two kinds of copy:
//   1. Keys in packages/shared/src/i18n — read through t(). These are already
//      translated for every locale.
//   2. Literal English written straight into a screen (a placeholder, a
//      section title, a button label). This file is the second kind's
//      dictionary: the exact English string on the left, the Tamizh string on
//      the right.
//
// Why a literal table instead of editing every screen: the string is written
// where it is used, so the table is the only place a translator has to look
// when the wording changes — and a screen that forgot to use t() still renders
// in Tamizh instead of leaking English into a Tamizh session.
//
// Rules:
//   • Only UI copy belongs here. Never a recipe title, a chat message or any
//     other user content — translateLiteral only matches EXACT strings, so
//     user data is untouched by construction.
//   • A missing entry falls back to the original English. The fallback is
//     silent on purpose: a half-translated screen is better than a blank one.
/** English → Tamizh. Keys are exact, case-sensitive strings. */
export const TAMIL_LITERALS: Record<string, string> = {
  // ── common ───────────────────────────────────────────────────────────────
  'About Uneats': 'Uneats பற்றி',
  'Account, cooking, privacy and billing': 'கணக்கு, சமையல், தனியுரிமை மற்றும் பில்லிங்',
  'Add item': 'பொருள் சேர்',
  'Add recipe or start a session': 'செய்முறை சேர் அல்லது அமர்வைத் தொடங்கு',
  'Add something new, or cook with a partner.': 'புதிதாக ஏதாவது சேர், அல்லது துணையுடன் சமை.',
  'Add to pantry': 'பேன்ட்ரியில் சேர்',
  'Add your first recipe': 'உங்கள் முதல் செய்முறையைச் சேர்',
  'Agent hub': 'ஏஜெண்ட் மையம்',
  'AI agents': 'AI முகவர்கள்',
  Allow: 'அனுமதி',
  'Ask Uneats': 'Uneats-இடம் கேள்',
  'Auto-buy': 'தானியாக வாங்கு',
  'Auto-buy settings': 'தானியாக வாங்கும் அமைப்புகள்',
  'Available apps': 'கிடைக்கும் செயலிகள்',
  Avatar: 'அவதாரம்',
  Back: 'பின்',
  'Back to language choice': 'மொழி தேர்வுக்குத் திரும்பு',
  Beginner: 'தொடக்கநிலை',
  Cancel: 'ரத்து',
  Close: 'மூடு',
  'Close action sheet': 'செயல் தாளை மூடு',
  'Close add item sheet': 'பொருள் சேர் தாளை மூடு',
  'Close booking sheet': 'முன்பதிவு தாளை மூடு',
  Connected: 'இணைக்கப்பட்டது',
  'Connected apps': 'இணைக்கப்பட்ட செயலிகள்',
  'Linked apps': 'இணைக்கப்பட்ட செயலிகள்',
  'Could not load': 'ஏற்ற முடியவில்லை',
  Description: 'விவரம்',
  Draft: 'வரைவு',
  'Draft restored — tap Save to keep it.': 'வரைவு மீட்டமைக்கப்பட்டது — சேமிக்க கேள்.',
  'Edit profile': 'செயலி திருத்து',
  'Enable auto-buy': 'தானியாக வாங்கும் தொழிலை இயக்கு',
  Expired: 'காலாவதியானது',
  'Expiry date': 'காலாவதி தேதி',
  'Expiry date (YYYY-MM-DD)': 'காலாவதி தேதி (YYYY-MM-DD)',
  'Give a recipe a day and it shows up here.': 'ஒரு செய்முறைக்கு ஒரு நாள் தர, அது இங்கே தெரியும்.',
  'Go back': 'பின் செல்',
  'Home cook': 'வீட்டுச் சமையல்காரர்',
  'How many does this serve?': 'இது எத்தனை பேருக்குப் பரிமாறும்?',
  'Imperial (oz, lb)': 'இம்பீரியல் (oz, lb)',
  'Import a post, record a voice note, or write your own.': 'ஒரு பதிவை இம்போர்ட் செய், குரல் குறிப்பைப் பதிவு செய், அல்லது நீயே எழுது.',
  'Import from a link': 'இணைப்பிலிருந்து இம்போர்ட்',
  'Import from a link or write it yourself': 'இணைப்பிலிருந்து இம்போர்ட் செய் அல்லது நீயே எழுது',
  Inbox: 'இன்பாக்ஸ்',
  'Items': 'பொருட்கள்',
  Language: 'மொழி',
  'Loading imports…': 'இம்போர்ட்கள் ஏற்றுகின்றன…',
  'Loading recipe…': 'செய்முறை ஏற்றுகிறது…',
  'Loading your recipes…': 'உங்கள் செய்முறைகள் ஏற்றுகின்றன…',
  'Low confidence — review': 'குறைந்த நம்பிக்கை — மதிப்பாய்வு',
  'Metric (g, ml)': 'மெட்ரிக் (g, ml)',
  'Monthly ledger': 'மாதாந்திரப் பதிவேடு',
  'My workspaces': 'என் பணியிடங்கள்',
  'Name it once, then let Uneats track expiry.': 'ஒருமுறை பெயர் இடு, பின்னர் Uneats காலாவதியைக் கண்காணிக்கும்.',
  'New tag': 'புதிய குறிச்சொல்',
  'No apps connected yet': 'இன்னும் செயலிகள் இணைக்கப்படவில்லை',
  'No recipes to plan yet': 'திட்டமிட செய்முறைகள் இன்னும் இல்லை',
  'Not a recipe': 'செய்முறை அல்ல',
  'Nothing here yet': 'இங்கே இன்னும் எதுவும் இல்லை',
  'Nothing imported yet': 'இன்னும் எதுவும் இம்போர்ட் செய்யப்படவில்லை',
  'Nothing planned yet': 'இன்னும் எதுவும் திட்டமிடப்படவில்லை',
  Notifications: 'அறிவிப்புகள்',
  Pantry: 'பேன்ட்ரி',
  'Paste a link': 'இணைப்பை ஒட்டு',
  'Paste a recipe link or text…': 'செய்முறை இணைப்பை அல்லது உரையை ஒட்டு…',
  'Per-transaction cap (₹)': 'ஒரு பரிவர்த்தனைக்கான வரம்பு (₹)',
  'Per-transaction cap in rupees': 'ரூபாயில் ஒரு பரிவர்த்தனை வரம்பு',
  'Plan a meal': 'உணவு திட்டமிடு',
  'Plan your first meal': 'உங்கள் முதல் உணவைத் திட்டமிடு',
  'Privacy & vault': 'தனியுரிமை & காப்புப்பிரதி',
  Pro: 'தொழில்முறை',
  'Profile and settings': 'செயலி மற்றும் அமைப்புகள்',
  'Quantities adjust with servings': 'பரிமாற்றங்களுக்கு ஏற்ப அளவுகள் மாறும்',
  Quantity: 'அளவு',
  Queued: 'வரிசையில்',
  'Reading shared image…': 'பகிரப்பட்ட படம் வாசிக்கப்படுகிறது…',
  Ready: 'தயார்',
  Retry: 'மீண்டும் முயற்சி',
  'Run out': 'தீர்ந்தது',
  'Save as bookmark': 'புக்க்மார்க் ஆகச் சேமி',
  Savings: 'சேமிப்புகள்',
  Schedule: 'திட்டமிடு',
  Settings: 'அமைப்புகள்',
  'Sign out': 'வெளியேறு',
  Support: 'ஆதரவு',
  Tags: 'குறிச்சொற்கள்',
  'Units': 'அலகுகள்',
  'Uploaded': 'பதிவேற்றப்பட்டது',
  'Uploading…': 'பதிவேற்றுகிறது…',
  'Use these first to cut down waste': 'வீணாகாத இவற்றை முதலில் பயன்படுத்து',
  'Voice note': 'குரல் குறிப்பு',
  Web: 'வெப்',
  'Welcome to Uneats': 'Uneats-க்கு வரவேற்கிறோம்',
  'What’s cooking?': 'என்ன சமைக்கிறீர்கள்?',
  "What's cooking?": 'என்ன சமைக்கிறீர்கள்?',
  'Your library is empty': 'உங்கள் நூலகம் காலியாக உள்ளது',
  'Your technique': 'உங்கள் நுட்பம்',
  'collection id': 'கலெக்ஷன் id',
  'fewer servings': 'குறைந்த பரிமாற்றங்கள்',
  'more servings': 'அதிக பரிமாற்றங்கள்',
  min: 'நிமி',
  'to taste': 'நடைமுறைக்கு',

  // ── recipe editor ───────────────────────────────────────────────────────
  'Cook min': 'சமை நிமி',
  'Cook minutes': 'சமையல் நிமிடங்கள்',
  'Cover photo': 'மேல் படம்',
  Cuisine: 'சமையல் வகை',
  'Cuisine (e.g. north indian, thai)': 'சமையல் வகை (எ.கா. வட இந்தியன், தாய்)',
  'Choose cover photo': 'மேல் படத்தைத் தேர்வு செய்',
  'Choose from your library': 'உங்கள் நூலகத்திலிருந்து தேர்வு செய்',
  Ingredients: 'மூலப்பொருட்கள்',
  'Ingredient name': 'மூலப்பொருளின் பெயர்',
  'Quantity (e.g. 2, 1/2)': 'அளவு (எ.கா. 2, 1/2)',
  'Unit (g, cup, tbsp)': 'அலகு (g, cup, tbsp)',
  'Add ingredient row': 'மூலப்பொருள் வரிசையைச் சேர்',
  'Remove ingredient': 'மூலப்பொருளை நீக்கு',
  'Add another ingredient': 'மேலும் ஒரு மூலப்பொருளைச் சேர்',
  'Group ingredients with a line like [For the sauce]': 'மூலப்பொருட்களை [சாஸுக்கு] போன்ற வரியால் தொகுப்பு',
  Method: 'முறை',
  'Method, one step per line': 'முறை, ஒவ்வொரு படியிலும்',
  Notes: 'குறிப்புகள்',
  'Notes (optional)': 'குறிப்புகள் (விருப்பம்)',
  'Prep min': 'தயாரிப்பு நிமி',
  'Prep minutes': 'தயாரிப்பு நிமிடங்கள்',
  'Recipe details': 'செய்முறை விவரங்கள்',
  'Recipe link': 'செய்முறை இணைப்பு',
  'Recipe title': 'செய்முறைத் தலைப்பு',
  Recipes: 'செய்முறைகள்',
  'Save recipe': 'செய்முறையைச் சேமி',
  'Short description': 'சுருக்கமான விவரம்',
  'Social post, blog article or recipe video': 'சமூகப் பதிவு, வலைப்பதிவு அல்லது செய்முறை வீடியோ',
  'Timers per step (minutes, optional)': 'ஒவ்வொரு படிக்கும் டைமர் (நிமிடங்கள், விருப்பம்)',
  Unit: 'அலகு',
  Photo: 'படம்',
  'Photo unavailable': 'படம் கிடைக்கவில்லை',

  // ── AI + agent surfaces ─────────────────────────────────────────────────
  'Ask about recipes or ingredients': 'செய்முறைகள் அல்லது மூலப்பொருட்கள் பற்றிக் கேள்',
  'Add to my recipes': 'என் செய்முறைகளில் சேர்',
  'Start cooking this recipe': 'இந்த செய்முறையைச் சமைத்தலைத் தொடங்கு',
  'Save this recipe': 'இந்த செய்முறையைச் சேமி',
  'Paste your recipe here': 'உங்கள் செய்முறையை இங்கே ஒட்டுங்கள்',
  'Paste the recipe text — Uneats reads the ingredients and quantities for you.':
    'செய்முறை உரையை ஒட்டுங்கள் — Uneats மூலப்பொருட்களையும் அளவுகளையும் படிக்கிறது.',
  'Extract with Uneats': 'Uneats-ஆல் எடுக்கு',
  'Uneats is reading your recipe…': 'Uneats உங்கள் செய்முறையைப் படிக்கிறது…',
  'Ingredients added': 'மூலப்பொருட்கள் சேர்க்கப்பட்டன',
  'Could not read the recipe': 'செய்முறையைப் படிக்க முடியவில்லை',
  'Uneats could not turn that into a recipe. Paste the ingredients as plain lines instead.':
    'Uneats அதைச் செய்முறையாக மாற்ற முடியவில்லை. மூலப்பொருட்களை வெறும் வரிகளாக ஒட்டுங்கள்.',
  'Servings': 'பரிமாற்றங்கள்',
  'Start Cooking Partner': 'சமையல் துணையைத் தொடங்கு',
  'Start cooking': 'சமைத்தலைத் தொடங்கு',
  'Added to pantry': 'பேன்ட்ரியில் சேர்க்கப்பட்டது',
  'Recipe ingredients were added to your pantry.': 'செய்முறை மூலப்பொருட்கள் உங்கள் பேன்ட்ரியில் சேர்க்கப்பட்டன.',
  'Cooking this week': 'இந்த வாரம் சமைக்கவுள்ளன',
  'Every share lands here — watch it become a recipe':
    'ஒவ்வொரு பகிர்வும் இங்கே வரும் — அது செய்முறையாக மாறுவதைப் பாருங்கள்',
  'Say your ingredients and method — Uneats writes them down':
    'உங்கள் மூலப்பொருட்களையும் முறையையும் சொல்லுங்கள் — Uneats எழுதித் தரும்',
  'Your recording will be transcribed and turned into a recipe draft.':
    'உங்கள் பதிவு எழுத்தாக்கப்பட்டு ஒரு செய்முறை வரைவாக மாற்றப்படும்.',
  'Requires AI Pro+ or Team. Orders still need confirmation.':
    'AI Pro+ அல்லது Team தேவை. ஆர்டர்களுக்கு உறுதிப்படுத்தல் தேவை.',
  'Hard limit ₹15,000 per transaction (UPI Autopay). Default ₹2,000.':
    'ஒரு பரிவர்த்தனைக்கு கடுமை வரம்பு ₹15,000 (UPI Autopay). இயல்பு ₹2,000.',
  'onion, peanut butter, ghee': 'வெங்காயம், நாட்டாத்தெலுங்காய், நெய்',
  // ── remaining screen copy (sweep audit) ────────────────────────────────
  'Choose your language': 'உங்கள் மொழியைத் தேர்ந்தெடுக்கவும்',
  'Cooking IQ': 'சமையல் அறிவு',
  'Cooking memory': 'சமையல் நினைவகம்',
  "Don't allow": 'அனுமதிக்காதே',
  'Extracting…': 'பிரித்தெடுக்கிறது…',
  Failed: 'தோல்வி',
  Imports: 'இறக்குமதிகள்',
  'Item name': 'பொருளின் பெயர்',
  'Meal calendar': 'உணவு நாட்காட்டி',
  "Offline — showing what's cached; edits sync when you reconnect":
    'இணையமில்லை — சேமித்தவை காட்டப்படுகின்றன; மீண்டும் இணையும்போது மாற்றங்கள் ஒத்திசைக்கப்படும்',
  Qty: 'அளவு',
  'Recently saved': 'சமீபத்தில் சேமித்தவை',
  'Recipe cover photo': 'செய்முறை மேல் படம்',
  'Save to your recipes': 'உங்கள் செய்முறைகளில் சேமி',
  'Skill level': 'திறன் நிலை',
  'Two quick preferences, then we check your secure backup.':
    'இரண்டு விரைவு விருப்பங்கள், பிறகு உங்கள் பாதுகாப்பான காப்புப்பிரதியைச் சரிபார்க்கிறோம்.',
  "We'll extract the ingredients and steps automatically.":
    'மூலப்பொருட்களையும் படிகளையும் தானாகப் பிரித்தெடுக்கிறோம்.',
  'Your recipes, your week, and a partner at the stove.':
    'உங்கள் செய்முறைகள், உங்கள் வாரம், அடுப்பில் ஒரு துணை.',
  'What&rsquo;s cooking?': 'என்ன சமைக்கிறீர்கள்?',
  'Add a title': 'தலைப்பு சேர்',
  'Give this recipe a name before saving.': 'சேமிக்கும் முன் இந்தச் செய்முறைக்கு ஒரு பெயர் இடுங்கள்.',
  'Add ingredients and steps': 'மூலப்பொருட்களையும் படிகளையும் சேர்',
  'A recipe needs at least one ingredient and one step.':
    'ஒரு செய்முறைக்கு குறைந்தது ஒரு மூலப்பொருளும் ஒரு படியும் தேவை.',
  'Auto-buy updated': 'தானிய வாங்குதல் புதுப்பிக்கப்பட்டது',
  'Your caps apply to every confirmed order.': 'உங்கள் வரம்புகள் ஒவ்வொரு உறுதி செய்யப்பட்ட ஆர்டருக்கும் பொருந்தும்.',
  'Saved offline': 'இணையமின்றி சேமிக்கப்பட்டது',
  "We'll import this when you sign in and reconnect.":
    'நீங்கள் உள்நுழைந்து மீண்டும் இணையும்போது இதை இறக்குமதி செய்கிறோம்.',
  'Already in your library': 'ஏற்கனவே உங்கள் நூலகத்தில் உள்ளது',
  'Import queued': 'இறக்குமதி வரிசையில் உள்ளது',
  'Check Imports for the extracted recipe.': 'பிரித்தெடுக்கப்பட்ட செய்முறைக்கு இறக்குமதிகள் பார்க்கவும்.',
  'Import limit reached': 'இறக்குமதி வரம்பு எட்டப்பட்டது',
  'Upgrade your plan for more imports — see Settings → Billing.':
    'மேலும் இறக்குமதிகளுக்கு உங்கள் திட்டத்தை மேம்படுத்துங்கள் — அமைப்புகள் → பில்லிங் பார்க்கவும்.',
  "Couldn't save": 'சேமிக்க முடியவில்லை',
  'Unknown error': 'தெரியாத பிழை',
  'Add photo': 'படம் சேர்',
  'Replace photo': 'படத்தை மாற்று',
  // Kitchen agents (NF9–NF16): weekday chips and the planning placeholder are
  // written straight into the screen as literals, so they belong here.
  Sun: 'ஞாயி',
  Mon: 'திங்',
  Tue: 'செவ்',
  Wed: 'புத',
  Thu: 'வியா',
  Fri: 'வெள்',
  Sat: 'சனி',
  'Plan three quick dinners and order the missing items': 'மூன்று விரைவு இரவு உணவுகளைத் திட்டமிட்டு, இல்லாதவற்றை ஆர்டர் செய்',
};

/** Patterns the table cannot express (they carry a number). */
const TAMIL_PATTERNS: Array<[RegExp, (m: RegExpMatchArray) => string]> = [
  [/^Step (\d+)$/, (m) => `படி ${m[1]}`],
  [/^Timer for step (\d+)$/, (m) => `படி ${m[1]} டைமர்`],
  [/^Add photo for step (\d+)$/, (m) => `படி ${m[1]} படம் சேர்`],
  [/^Replace photo for step (\d+)$/, (m) => `படி ${m[1]} படத்தை மாற்று`],
  [/^Diet tag (.+)$/, (m) => `உணவுக் குறிச்சொல் ${m[1]}`],
  [/^Type (.+) to confirm$/, (m) => `உறுதிப்படுத்த "${m[1]}" என்று தட்டச்சிடுங்கள்`],
];

/**
 * Translate a literal UI string for a given locale.
 *
 * Only the Tamizh locale is covered by this table; every other locale keeps
 * the literal it was written with, which is the same behaviour it had before.
 * User content is never matched (exact strings only), so a recipe called
 * "Method" stays "Method" inside the body of a recipe.
 *
 * The locale is a parameter so the table stays a pure function — the runtime
 * wrapper (translateLiteral) supplies the active one.
 */
export function translateLiteralIn(text: string, locale: string): string {
  if (typeof text !== 'string' || !text) return text;
  if (locale !== 'ta') return text;
  const direct = TAMIL_LITERALS[text];
  if (direct) return direct;
  for (const [pattern, format] of TAMIL_PATTERNS) {
    const m = text.match(pattern);
    if (m) return format(m);
  }
  return text;
}
