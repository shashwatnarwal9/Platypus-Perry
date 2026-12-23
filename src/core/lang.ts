// Section 9.3. Hindi means Devanagari script, Hinglish means Hindi in Latin letters. Tamil typed in Latin letters
// (Tanglish) is answered in Tamil script.
export type Lang = "en" | "hi" | "hinglish" | "ta";
export const LANGS: readonly Lang[] = ["en", "hi", "hinglish", "ta"];

const BY_CITY: Record<string, Lang> = { chennai: "ta", coimbatore: "ta", lucknow: "hi", patna: "hi", delhi: "hinglish", mumbai: "hinglish", jaipur: "hinglish" };

export const openerLanguage = (preferred: string | null | undefined, city: string): Lang =>
  LANGS.includes(preferred as Lang) ? (preferred as Lang) : (BY_CITY[city.trim().toLowerCase()] ?? "en");

export const TAMIL = /[\u0B80-\u0BFF]/u;
export const DEVANAGARI = /[\u0900-\u097F]/u;

// Words that only mean something in Hindi or Tamil typed in Latin letters. English look-alikes (do, to, main, hi,
// par, band, log) are left out on purpose.
const HINGLISH = new Set(
  ("hai hain nahi nahin nhi kya kyun kyu kal parso narso aaj subah shaam sham dopahar raat theek thik chahiye karo karna " +
    "kijiye karunga karungi karta karti kar bhej bhejo bhejna bhejiye dena dijiye mein mujhe mera meri mere ghar pe tha thi " +
    "aap aapka aapki tum hum ab abhi jao jaiye aaiye wapas waapas paas galat sahi accha acha achha batao bolo kaun jeeta baar " +
    "pagal dimaag dimag khao bekaar bekar lunga loonga lungi phir pehle kitna kitne kab kahan yahan wahan rok roko hoon hun " +
    "sakta sakti sakte toh bhi aur nahi mat maine kiya jaldi kabhi din baje bhaiya bhai haan haanji paisa paise rakhunga " +
    "rakhungi chhoot chhut muft liye wala wali kaisa kaise kuch koi aaya aayi raha rahi rahe hoga hogi diya").split(" "),
);
const TANGLISH = new Set(
  ("naalai nalaiku naaliku nalaikku inniki indru vendam venam venum vendum seri illa illai illae anuppunga vaanga vanga " +
    "kaalai kalai maalai malai madhiyam mathiyam enna romba ungal unga enakku naan panam pannunga panunga sollunga aama " +
    "aamaa irukku marunaal thirumbi theriyala theriyalai paakalaam pakkalam paakkalaam eppo venumnaalum seekiram kudunga " +
    "vechirupen vechiruppen naalaiku thingal sevvai budhan vyazhan vyazhakizhamai velli saayangaalam kaalaila thambi").split(" "),
);
// Short neutral messages keep the current language: STOP and UNSUBSCRIBE (the goodbye answers in theirs), HELP, ok,
// yes, digits, emoji.
const NEUTRAL = new Set("hmm hmmm hm umm stop unsubscribe help ok okay k yes yeah yep y no correct right sure thanks thank you haan han ha ji done".split(" "));

export function turnLanguage(text: string, current: Lang): Lang {
  if (TAMIL.test(text)) return "ta";
  if (DEVANAGARI.test(text)) return "hi";
  const words = text.toLowerCase().match(/[a-z]+/g) ?? [];
  if (words.every((w) => NEUTRAL.has(w))) return current;
  if (words.some((w) => TANGLISH.has(w))) return "ta";
  if (words.some((w) => HINGLISH.has(w))) return "hinglish";
  return "en";
}

// Devanagari and Tamil digits to ASCII, so pincodes and dates parse the same way in every script.
export const normalizeDigits = (s: string) =>
  s.replace(/[\u0966-\u096F]/gu, (d) => String(d.charCodeAt(0) - 0x0966)).replace(/[\u0BE6-\u0BEF]/gu, (d) => String(d.charCodeAt(0) - 0x0be6));
