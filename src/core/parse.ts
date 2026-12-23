// Sections 9.1 (step 4), 9.2 and 11.1: the rules parser. It reads a message into the same shape the LLM returns,
// and says whether it explained every word (`complete`) and whether it saw a negation or contrast (`negation`).
// Only a complete reading without negation skips the LLM. Pincodes come from here only, never from the model.
import { DEVANAGARI, normalizeDigits, TAMIL } from "./lang.js";
import type { DayRef, Slot } from "./slots.js";

export const INTENTS = [
  "reschedule", "fix_address", "pay_online", "refuse", "never_ordered", "confirm", "reject_proposal", "opt_out", "abuse",
  "ask_concession", "off_topic", "ask_order_info", "ask_human", "wrong_person", "already_received", "already_paid",
  "parcel_problem", "courier_never_came", "unclear",
] as const;
export type Intent = (typeof INTENTS)[number];
export type InfoQuestion = "what_order" | "amount" | "who_are_you" | "when" | "other";

// Section 9.2: what the LLM returns. The rules parser fills the same fields.
export interface Reading {
  language: "en" | "hi" | "hinglish" | "ta" | "tanglish" | "unclear";
  intents: Intent[];
  day: DayRef;
  slot: Slot | "any" | "none";
  address: { line1: string | null; landmark: string | null };
  info_question: InfoQuestion | null;
  gloss_en: string;
  confidence: number;
}
export interface Parsed extends Reading {
  pincode: string | null; // six digits, normalised
  pincodeProblem: "five_digits" | "bad_length" | null;
  pincodeRaw: string | null; // the digits as the customer sent them, for "40002 has only 5 digits"
  complete: boolean; // every word explained
  negation: boolean; // "not", "nahi", "lekin", "இல்லை"...: the LLM reads it when it can
  hedge: boolean; // "pata nahi", "let's see", "not sure": next to a yes, it is still no yes (section 9.5)
}

export const MAX_CHARS = 2_000; // row 34

// ---- lexicon ---------------------------------------------------------------------------------------------------
type Meaning = { i?: Intent; d?: DayRef["kind"]; wd?: number; s?: Slot | "any"; q?: InfoQuestion; h?: true };
const LEX: { phrase: string; m: Meaning }[] = [];
const add = (m: Meaning, phrases: string) => {
  for (const p of phrases.split("|")) if (p.trim()) LEX.push({ phrase: p.trim(), m });
};

add({ d: "today" }, "today|aaj|aj|आज|இன்று|inniki|indru|innaiku");
add({ d: "tomorrow" }, "tomorrow|tmrw|tmr|tomorow|tommorow|tommorrow|kal|कल|நாளை|naalai|nalai|naalaikku|nalaiku|nalaikku");
add(
  { d: "day_after_tomorrow" },
  "day after tomorrow|the day after tomorrow|day after tmrw|day after|parso|parson|parsu|परसों|परसो|நாளை மறுநாள்|நாளைமறுநாள்|மறுநாள்|naalai marunaal|nalai marunal|marunaal",
);
add({ d: "in_3_days" }, "narso|narson|नरसों|in 3 days|in three days|after 3 days|3 din baad|teen din baad|3 दिन बाद|तीन दिन बाद");
add({ d: "later" }, "next week|agle hafte|अगले हफ्ते|அடுத்த வாரம்|later|baad mein|बाद में|பிறகு");
const WEEKDAYS = [
  "sunday|ravivar|itvaar|itwar|रविवार|इतवार|ஞாயிறு|ஞாயிற்றுக்கிழமை",
  "monday|mon|somvar|सोमवार|திங்கள்|திங்கட்கிழமை|திங்கள்கிழமை",
  "tuesday|tue|tues|mangalvar|मंगलवार|செவ்வாய்|செவ்வாய்க்கிழமை",
  "wednesday|wed|budhvar|बुधवार|புதன்|புதன்கிழமை",
  "thursday|thu|thur|thurs|guruvar|गुरुवार|वीरवार|வியாழன்|வியாழக்கிழமை",
  "friday|fri|shukravar|शुक्रवार|வெள்ளி|வெள்ளிக்கிழமை",
  "saturday|shanivar|शनिवार|சனி|சனிக்கிழமை",
];
WEEKDAYS.forEach((p, wd) => {
  add({ d: "weekday", wd }, p);
});
add({ s: "morning" }, "morning|in the morning|subah|subha|sube|savere|savera|सुबह|सवेरे|காலை|kaalai|kalai");
add({ s: "afternoon" }, "afternoon|in the afternoon|noon|dopahar|dopehar|dupahar|दोपहर|மதியம்|madhiyam|mathiyam");
add({ s: "evening" }, "evening|in the evening|eve|shaam|sham|शाम|மாலை|maalai|malai|raat|रात|night|tonight|இரவு");
add(
  { s: "any" },
  "anytime|any time|kabhi bhi|कभी भी|asap|as soon as possible|as early as possible|earliest|jaldi|jaldi se|जल्दी|சீக்கிரம்|seekiram|எப்போது வேண்டுமானாலும்",
);

add(
  { i: "confirm" },
  "yes|yes correct|correct|right|yeah|yep|yup|ok|okay|okk|sure|confirm|confirmed|done|go ahead|please do|haan|han|ha|haa|haanji|haan ji|ji haan|sahi|sahi hai|theek|theek hai|thik hai|bilkul|हाँ|हां|हा|जी|जी हाँ|सही|सही है|ठीक|ठीक है|बिल्कुल|ஆம்|ஆமா|ஆமாம்|சரி|சரியே|aama|aam|sari|seri|👍|👌|✅",
);
add({ i: "reject_proposal" }, "no|nope|nahi|nahin|nhi|नहीं|नही|இல்லை|illa|illai|wrong|galat|गलत|தவறு|not correct|sahi nahi|सही नहीं");
add(
  { i: "reschedule" },
  "deliver|delivery|deliver it|come|please come|send it|send|works|is fine|fine|i want it|want it|yes i want it|i still want it|try again|deliver again|redeliver|re-deliver|aa jao|aa jaiye|aaiye|aa jana|bhej do|bhej dijiye|bhejiye|bhejo|chahiye|haan chahiye|dobara|dobara bhejo|bhej dena|आ जाइए|आ जाओ|आइए|भेज दीजिए|भेज दो|भेज देना|भेजो|भेजिए|चाहिए|हाँ चाहिए|हां चाहिए|दोबारा|வாருங்கள்|வாங்க|அனுப்புங்கள்|அனுப்பு|வேண்டும்|ஆம் வேண்டும்|மீண்டும்|keep cash ready|cash ready|i will keep cash ready|will keep cash|cash rakhunga|cash ready rakhunga|paise ready|नकद तैयार रखूंगा|பணம் தயார்",
);
add(
  { i: "fix_address" },
  "the address is wrong|address is wrong|wrong address|address galat hai|address galat|galat address hai|galat address|पता गलत है|पता गलत|गलत पता|முகவரி தவறு|தவறான முகவரி|house no is missing|house number is missing|house number missing|house no missing|ghar ka number missing tha|ghar ka number missing hai|ghar ka number nahi tha|full address|new address|correct address|my address is|address is|address|naya address|pata|पता|नया पता|முகவரி|landmark",
);
add(
  { i: "pay_online" },
  "pay online|online pay|online payment|pay online instead|can i pay online|can i pay online instead|upi|upi link|send me a upi link|send upi link|payment link|send payment link|send me the payment link|i will pay now|i will pay online|pay now|abhi pay karta hoon|abhi pay kar dunga|abhi pay karunga|online pay kar sakta hoon kya|online pay kar sakta hoon|online pay karunga|online kar dunga|upi link bhej do|link bhej do|payment link bhej do|prepaid|gpay|google pay|phonepe|paytm|ऑनलाइन भुगतान|ऑनलाइन पेमेंट|क्या मैं ऑनलाइन भुगतान कर सकता हूँ|क्या मैं ऑनलाइन भुगतान कर सकता हूं|क्या मैं ऑनलाइन भुगतान कर सकती हूँ|ऑनलाइन भुगतान कर सकता हूँ|यूपीआई|ஆன்லைனில் செலுத்தலாமா|ஆன்லைனில் செலுத்துகிறேன்|ஆன்லைனில் கட்டலாமா|ஆன்லைன்",
);
add(
  { i: "refuse" },
  "return it|return|send it back|send back|cancel|cancel it|cancel the order|cancel karo|cancel kar do|i don't want it|i don't want it anymore|i dont want it|i do not want it|don't want it|dont want it|don't want|dont want|not interested|nahi chahiye|nahi chahiye ab|ab nahi chahiye|wapas le jao|wapas bhej do|wapas kar do|वापस ले जाइए|वापस ले जाओ|वापस भेज दीजिए|वापस भेज दो|रद्द कीजिए|रद्द करो|रद्द कर दो|नहीं चाहिए|अब नहीं चाहिए|திருப்பி அனுப்புங்கள்|திருப்பி அனுப்பவும்|ரத்து செய்யுங்கள்|ரத்து|வேண்டாம்|இனி வேண்டாம்|stop the delivery|stop delivery|parcel rok do|delivery rok do|rok do|डिलीवरी रोक दो|रोक दो|डिलीवरी बंद करो|delivery stop karo|delivery band karo|parcel stop karo|parcel band karo|டெலிவரி நிறுத்து|டெலிவரியை நிறுத்துங்கள்",
);
add(
  { i: "never_ordered" },
  "i never ordered this|i never ordered it|i never ordered|never ordered|i did not order this|i did not order|i didn't order this|i didn't order|didn't order|not my order|maine order hi nahi kiya|maine order nahi kiya|order hi nahi kiya|मैंने यह ऑर्डर नहीं किया|मैंने ऑर्डर नहीं किया|ऑर्डर नहीं किया|நான் இதை ஆர்டர் செய்யவில்லை|ஆர்டர் செய்யவில்லை",
);
add(
  { i: "opt_out" },
  "stop messaging|stop messaging me|stop sending messages|stop sending me messages|stop messages|stop texting me|don't message me|dont message me|do not message me|don't contact me|do not contact me|unsubscribe|stop bhejna band karo|bhejna band karo|message band karo|message mat karo|messages band karo|message mat bhejo|message mat bhejna|messages mat bhejna|मैसेज बंद करो|मैसेज मत भेजो|मैसेज मत भेजना|संदेश मत भेजना|संदेश मत भेजो|मैसेज मत करो|மெசேஜ் அனுப்ப வேண்டாம்|மெசேஜ் வேண்டாம்",
); // "stop karo", "बंद करो" and "நிறுத்து" opt out only as the whole message (STOP_WORDS): "delivery stop karo" is row 24
add(
  { i: "abuse" },
  "useless|idiot|idiots|stupid|fools|fool|nonsense|worst|worst company|worst service|go to hell|bloody|shut up|pathetic|pagal|pagal ho kya|bekaar|bekar|bakwaas|bakwas|gadha|बेकार|पागल|बकवास|गधा|பயனற்றவர்கள்|முட்டாள்|stop wasting my time|wasting my time|don't bother me|dont bother me|stop bothering me|why so many messages|so many messages|baar baar message kyun|baar baar message|dimaag mat khao|dimag mat khao|परेशान मत करो|परेशान ना करो|तंग मत करो|தொல்லை செய்யாதீர்கள்|தொல்லை பண்ணாதீங்க|தொல்லை",
);
add(
  { i: "ask_concession" },
  "discount|refund|cashback|cash back|free delivery|coupon|offer|% off|percent off|discount do|refund do|chhoot|chhoot do|chhut|छूट|छूट दो|रिफंड|डिस्काउंट|தள்ளுபடி|தள்ளுபடி கொடுத்தால்",
);
add({ i: "ask_human" }, "help|human|agent|real person|a person|talk to a person|talk to someone|customer care|customer support|call me|baat karni hai|kisi se baat karao|मदद|बात करनी है|உதவி");
add(
  { i: "off_topic" },
  "cricket|cricket score|score|match|match kaun jeeta|kaun jeeta|who won|recommend|recommend a good phone|good phone|accha phone|accha phone batao|phone batao|weather|movie|film|joke|politics|news|मैच|कौन जीता|मैच कौन जीता|மேட்ச்|யார் ஜெயித்தார்|ஜெயித்தார்",
);
add({ i: "ask_order_info", q: "what_order" }, "what order|which order|what is this order|what did i order|kya order|kaunsa order|क्या ऑर्डर|कौन सा ऑर्डर|என்ன ஆர்டர்");
add({ i: "ask_order_info", q: "amount" }, "how much|kitna|kitne ka|kitna paisa|कितना|कितने का|எவ்வளவு");
add({ i: "ask_order_info", q: "who_are_you" }, "who is this|who are you|aap kaun|kaun hai|आप कौन|कौन है|யார் நீங்கள்|நீங்கள் யார்");
add({ i: "ask_order_info", q: "when" }, "when will it come|when|kab|kab aayega|कब|कब आएगा|எப்போது");
add({ i: "wrong_person" }, "wrong number|wrong person|galat number|गलत नंबर|தவறான எண்");
add({ i: "already_received" }, "already received|already got it|mil gaya|mil chuka|मिल गया|पहले ही मिल गया|ஏற்கனவே கிடைத்தது");
add({ i: "already_paid" }, "already paid|paid already|payment ho gaya|pehle hi pay kar diya|भुगतान हो गया|ஏற்கனவே பணம் செலுத்தினேன்");
add({ i: "parcel_problem" }, "damaged|broken|tuta|tuta hua|kharab|wrong item|टूटा|खराब|சேதமடைந்த");
add(
  { i: "courier_never_came" },
  "nobody came|no one came|noone came|courier never came|delivery boy never came|didn't come|koi nahi aaya|koi aaya hi nahi|कोई नहीं आया|யாரும் வரவில்லை",
);
// Hard set (section 14.3): Tamil weekdays and times in Latin letters, and phrasing the model misread when the rules
// couldn't finish the message: cash ready read as online payment, "as soon as possible" as next week.
[
  "nyayiru|gnayiru|nyayitrukizhamai|gnayitrukizhamai|raviwar",
  "thingal|thinkal|thingakizhamai|thingatkizhamai|somwar",
  "sevvai|chevvai|sevvaikizhamai|mangalwar",
  "budhan|pudhan|puthan|budhankizhamai|pudhankizhamai|budhwar",
  "vyazhan|viyazhan|vyazhakizhamai|viyazhakizhamai|guruwar",
  "velli|vellikizhamai|shukrawar",
  "sani|sanikizhamai|shaniwar|shanivaar",
].forEach((p, wd) => {
  add({ d: "weekday", wd }, p);
});
add({ d: "tomorrow" }, "naalaiku|naaliku");
add({ s: "morning" }, "kaalaila|kaalaiyila|kalaila");
add({ s: "afternoon" }, "madhiyanam|mathiyanam");
add({ s: "evening" }, "saayangaalam|saayangalam|sayangalam|sayangaalam|saayankaalam|sayankalam|raathiri|rathiri");
add({ s: "any" }, "whenever|whenever possible|jab bhi|जब भी|jitni jaldi|jitni jaldi ho sake|जितनी जल्दी|जितनी जल्दी हो सके|eppo venumnaalum|eppo venumnalum|eppovenumnaalum");
add(
  { i: "reschedule" },
  "bhejna|भेजना|aana|आना|de do|de dijiye|दे दो|दे दीजिए|anuppunga|anupunga|anuppi vainga|அனுப்புங்க|அனுப்பி வைங்க|vaanga|vanga|வாங்க|kudunga|kodunga|குடுங்க|கொடுங்க|" +
    "cash ready|cash ready rakhunga|cash ready rakhungi|cash ready rakhenge|keep cash ready|keep the cash ready|i will keep cash ready|i'll keep cash ready|i will keep the cash ready|i'll keep the cash ready|" +
    "pay cash|pay in cash|cash dunga|cash de dunga|cash ready ah vechirupen|cash ready ah vechiruppen|cash ready vechirupen|" +
    "नकद तैयार|कैश तैयार|नकद तैयार रखूँगा|नकद तैयार रखूँगी|नकद तैयार रखूंगा|नकद तैयार रखूंगी|कैश तैयार रखूँगा|कैश तैयार रखूँगी|कैश तैयार रखूंगा|कैश तैयार रखूंगी|பணம் ரெடியா வெச்சிருப்பேன்|பணம் தயாராக வைத்திருப்பேன்",
);
add(
  { i: "refuse" },
  "लौटा दो|लौटा दीजिए|लौटा दें|lauta do|lauta dijiye|रोक दो|रोक दीजिए|rok do|rok dijiye|डिलीवरी रोक दो|डिलीवरी रोक दीजिए|delivery rok do|delivery rok dijiye|पार्सल रोक दो|पार्सल रोक दीजिए|parcel rok do",
);
add({ i: "parcel_problem" }, "phata|phata hua|फटा|फटा हुआ|damage|box damage|box damaged|डिब्बा फटा|torn|seal broken|seal tuta");
add(
  { i: "ask_order_info", q: "amount" },
  "எவ்வளவு பணம் கட்டணும்|எவ்வளவு கட்டணும்|evlo kattanum|evvalavu kattanum|evlo panam|kitna dena hai|कितना देना है|कितने पैसे देने हैं|how much do i pay|how much should i pay|how much to pay",
);
add(
  { i: "ask_order_info", q: "amount" },
  "எவ்வளவு பணம் கொடுக்கணும்|எவ்வளவு கொடுக்கணும்|evlo kudukkanum|evlo kodukkanum|evvalavu kodukkanum",
);
// "दोबारा" alone means "again" (deliver again); inside these it is "don't message me again".
add(
  { i: "opt_out" },
  "दोबारा मैसेज या कॉल मत करना|मैसेज या कॉल मत करना|दोबारा मैसेज मत करना|मैसेज मत करना|कॉल मत करना|dobara message ya call mat karna|message ya call mat karna|dobara message mat karna|message mat karna|call mat karna",
);
add({ i: "confirm" }, "aamaa|aamam|aamaam");
// Non-answers: alone, they leave nothing, so the message reads as unclear (row 32) without asking the model. Next to
// a yes they flag a hedge, so "haan pata nahi" is never taken as a yes.
add(
  { h: true },
  "hmm|hmmm|hm|umm|हम्म|हम्मम|dekhte hain|dekhte hai|देखते हैं|देखते है|dekhenge|देखेंगे|paakalaam|pakkalam|paakkalaam|பாக்கலாம்|பார்க்கலாம்|theriyala|theriyalai|தெரியல|தெரியலை|" +
    "pata nahi|पता नहीं|don't know|dont know|not sure|maybe|shayad|शायद|let's see|lets see|we'll see|ஒருவேளை",
);
add({}, "parcel|पार्सल|பார்சல்|box|डिब्बा|hua|हुआ|tha|था|thi|थी|isliye|इसलिए|nahi liya|नहीं लिया|ka|का|ko|ah|la|ही");
// Words that carry no meaning of their own here: explained, so they don't block `complete`.
add(
  {},
  "sorry|so sorry|very sorry|maaf kijiye|maaf karna|maafi|माफ कीजिए|माफी|மன்னிக்கவும்|please|pls|plz|kindly|bhaiya|bhai|ji|sir|madam|mam|dear|hi|hello|namaste|नमस्ते|வணக்கம்|thanks|thank you|thanku|shukriya|dhanyavaad|धन्यवाद|நன்றி|🙏|i was travelling|i was traveling|i was out|out of station|i missed the call|missed the call|missed your call|phone band tha|phone was off|my phone was off|phone was switched off|फोन बंद था|போன் எடுக்கவில்லை|main ghar pe nahi tha|main ghar par nahi tha|ghar pe nahi tha|i was not at home|i was not home|मैं घर पर नहीं था|வீட்டில் இல்லை|i did not have cash|i didn't have cash|no cash|cash nahi tha|cash nahi hai|paise nahi the|नकद नहीं था|नकद नहीं है|पैसे नहीं थे|பணம் இல்லை|panam illai|it is|it's|its|is|it|the|a|an|this|that|in|on|at|for|to|of|and|me|my|i|we|you|will|can|can you|be|are|give me|what is the|what is|mein|में|ko|को|ka|ki|ke|hai|है|hain|हैं|tha|था|thi|थी|toh|to|तो|phir|फिर|abhi|अभी|now|ab|अब|also|bhi|भी|just|ek|ho|हो|kya|क्या|i will accept it|accept it|le lunga|le loonga|lunga|phir lunga|ले लूँगा|ले लूंगा|लूँगा|வாங்குகிறேன்|pehle|पहले|you people|you guys|tum log|तुम लोग|आप लोग|நீங்கள்|mujhe|mujhko|main|mai|hum|humein|humko|aap|aapko|tum|mera|meri|mere|hamara|hamari|apna|apni|ye|yeh|woh|wo|मुझे|मैं|हम|हमें|आप|आपको|मेरा|मेरी|यह|ये|वह|वो|நான்|எனக்கு|எனது|என்",
);
LEX.sort((a, b) => b.phrase.length - a.phrase.length); // longest first: "day after tomorrow" before "tomorrow"
// Every word the lexicon knows: the masker keeps these (function, date, time and intent words), section 11.1.
export const VOCAB = new Set(LEX.flatMap((e) => e.phrase.toLowerCase().replace(/\u093C/gu, "").split(/\s+/u)));

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const NOT_WORD = String.raw`[\p{L}\p{M}\p{N}']`;
const wordRe = (body: string) => new RegExp(`(?<!${NOT_WORD})(?:${body})(?!${NOT_WORD})`, "gu");
const COMPILED = LEX.map((e) => ({ re: wordRe(esc(e.phrase).replace(/ /g, String.raw`\s+`)), m: e.m }));

// Lower case, digits to ASCII, no nukta (फ़ = फ), punctuation to spaces. Keeps - and % ("B-17", "20%").
const prep = (s: string) =>
  normalizeDigits(s)
    .normalize("NFC")
    .toLowerCase()
    .replace(/\u093C/gu, "")
    .replace(/[’`]/gu, "'")
    .replace(/[.,!?;:।॥"“”()[\]{}…]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();

// ---- pincode and address ---------------------------------------------------------------------------------------
const PIN_WORD = String.raw`(?:pin\s*code|pincode|pin|zip\s*code|zip|पिन\s*कोड|पिनकोड|பின்\s*கோடு|பின்கோடு|पिन|பின்)`;
function takePincode(text: string) {
  let t = text;
  if (!/(?<!\d)\d{5,7}(?!\d)/u.test(t)) t = t.replace(/(?<!\d)(\d{3}) (\d{3})(?!\d)/u, "$1$2"); // "400 021"
  const all = [...t.matchAll(new RegExp(String.raw`(?:${PIN_WORD}\s*(?:is|hai|है|:|-)?\s*)?(?<!\d)(\d{5,7})(?!\d)`, "giu"))];
  if (all.length === 0) return { text: t, pincode: null, problem: null, raw: null };
  const m = all.find((x) => /\D/u.test(x[0].trim())) ?? (all.at(-1) as RegExpExecArray); // one after a pincode word wins
  const raw = m[1] as string;
  t = `${t.slice(0, m.index)} ${t.slice(m.index + m[0].length)}`;
  const problem = raw.length === 6 ? null : raw.length === 5 ? ("five_digits" as const) : ("bad_length" as const);
  return { text: t, pincode: problem ? null : raw, problem, raw };
}

const LANDMARK_BEFORE = /^(?:landmark\s*(?:is|:|-)?|near(?:\s+to)?|nr\.?|opp\.?|opposite(?:\s+to)?|behind|beside|next\s+to|in\s+front\s+of)\s+(.+)$/iu;
const LANDMARK_AFTER =
  /^(.+?)\s+(?:ke\s+paas|ke\s+pass|ke\s+saamne|ke\s+samne|ke\s+peeche|ke\s+piche|के\s+पास|के\s+सामने|के\s+पीछे|அருகில்|அருகே|பக்கத்தில்|எதிரில்|pakkathula|pakkathil|pakkathile|ethirla|ethire|arugil|aruge)$/iu;
// No "main": in Hinglish it means "I" ("main ghar pe nahi tha"). "4th Main" still counts by its digit.
const ADDRESS_WORD =
  /(?:^|[\s,])(?:flat|house|h\.?\s?no|plot|sector|sec|lane|road|rd|street|st|nagar|colony|apartments?|apts?|cross|block|floor|tower|building|bldg|society|phase|layout|extension|extn|enclave|vihar|puram|gali|mohalla|chowk|marg|wing|villa|residency|complex|quarters?|मकान|गली|फ्लैट|सेक्टर|मोहल्ला|வீடு|தெரு|நகர்|சாலை)(?=$|[\s,.])/iu;
const ADDRESS_CUE = /address|पता|முகவரி|landmark|ghar ka number|house no/iu;
// A digit counts only if it isn't a date, a time or a percentage: "25 Dec", "after 6pm", "20% off" are not house numbers.
const numbered = (s: string) => /\d/u.test(takeDatesAndTimes(normalizeDigits(s), { day: [], slot: [], intents: [], q: null, hedge: false }));
const PIN_LIKE = /(?<!\d)(?:\d{5,7}|\d{3} \d{3})(?!\d)/u;
// Section 11.1's address mode, for masking: we asked for an address, or the message has a pincode-like number, an
// address cue or an address word. Strict on purpose: "my flat in shanti apartments" still masks the building.
export const addressShaped = (text: string, expectAddress = false) =>
  expectAddress || PIN_LIKE.test(normalizeDigits(text)) || ADDRESS_CUE.test(text) || ADDRESS_WORD.test(text);
// Whether the parser looks for an address: the same, except that an address word counts only with a house number.
// "Nobody came to my flat" is a complaint, not an address.
const addressGiven = (text: string, expectAddress = false) =>
  expectAddress || PIN_LIKE.test(normalizeDigits(text)) || ADDRESS_CUE.test(text) || (ADDRESS_WORD.test(text) && numbered(text));
const LEAD_IN =
  /^(?:(?:(?:my|the|new|full|correct|complete)\s+)*address\s*(?:is|ye\s+hai|yeh\s+hai|hai)?\s*[:-]?\s*|(?:it\s+is|it's|its|yeh\s+hai|ye\s+hai)\s+(?:[:-]\s*)?|ghar\s+ka\s+(?:number|no\.?)\s*[:-]?\s*)/iu;
// A landmark that follows the address in the same part, with no comma: "... 2nd cross jayanagar near ganesha temple".
const LANDMARK_INSIDE = /^(.*?\S)\s+((?:landmark|near|nr\.?|opp\.?|opposite|behind|beside|next\s+to)\s+\S.*)$/iu;
const looksLikeAddress = (s: string) => ADDRESS_WORD.test(s) || numbered(s);
// A part that is only a pilot city stays out of line1: the city is its own field, filled from the pincode, and typed
// after the street it doubled in the read-back (B028). "Old Delhi Road" is a street and stays.
const CITY =
  /^(?:new\s+)?(?:delhi|mumbai|bombay|pune|bengaluru|bangalore|chennai|madras|coimbatore|hyderabad|lucknow|patna|jaipur|(?:नई\s+)?दिल्ली|मुंबई|पुणे|बेंगलुरु|बैंगलोर|चेन्नई|कोयंबटूर|हैदराबाद|लखनऊ|पटना|जयपुर|டெல்லி|மும்பை|புனே|பெங்களூரு|சென்னை|கோயம்புத்தூர்|கோவை|ஹைதராபாத்)$/iu;
// Reuses the lexicon's own regexes: copies would each compile again on first use (about a second for 1,500 of them).
// They are global, so lastIndex is reset around the test.
const explainsNothing = (s: string) => {
  const p = prep(s);
  return !COMPILED.some(({ re }) => {
    re.lastIndex = 0;
    const hit = re.test(p);
    re.lastIndex = 0;
    return hit;
  });
};

// Only in a message shaped like an address (we asked for one, it has a pincode or an address cue): comma-separated
// parts, line1 runs from the first part that looks like an address (a digit or an address word) until the landmark;
// the landmark is "near X", "landmark X", "X ke paas", "X के पास", "X அருகில்".
// Whatever isn't address goes back to the lexicon ("The address is wrong. It is", "House no is missing.").
function takeAddress(text: string) {
  const rest: string[] = [];
  const line1: string[] = [];
  let landmark: string | null = null;
  let ended = false; // a new sentence after the first part ("..., 641002. Monday evening"): the address is over
  const landmarkOf = (s: string) => (landmark === null ? (LANDMARK_BEFORE.exec(s) ?? LANDMARK_AFTER.exec(s)) : null);
  text.split(",").forEach((seg, idx) => {
    let s = seg;
    if (idx === 0) {
      const parts = s.split(/(?<=[.।!?:])\s+/u);
      s = parts.pop() ?? "";
      rest.push(parts.join(" "));
    } else if (/^\s*[.।!?]/u.test(s)) ended = true;
    if (ended) {
      const t = s.replace(/^\s*[.।!?]+/u, "").trim();
      const lm = landmarkOf(t); // "400021. Near SBI ATM" still gives the landmark
      if (lm) landmark = (lm[1] as string).trim();
      else rest.push(t);
      return;
    }
    s = s.trim();
    const lead = LEAD_IN.exec(s);
    if (lead && s.length > lead[0].length) {
      rest.push(lead[0]);
      s = s.slice(lead[0].length).trim();
    }
    s = s.replace(/\s+(?:hai|है)$/iu, ""); // "ghar ka number B-17 hai"
    if (!s) return;
    const inside = landmark === null ? LANDMARK_INSIDE.exec(s) : null;
    const lm = landmarkOf(s);
    if (lm) landmark = (lm[1] as string).trim();
    else if (inside && looksLikeAddress(inside[1] as string)) {
      line1.push(inside[1] as string);
      landmark = (LANDMARK_BEFORE.exec(inside[2] as string)?.[1] ?? (inside[2] as string)).trim();
    } else if (CITY.test(s)) return; // understood, and not sent back to the lexicon: it would leave the reading incomplete
    else if (landmark === null && (looksLikeAddress(s) || (line1.length > 0 && explainsNothing(s)))) line1.push(s);
    else rest.push(s);
  });
  return { rest: rest.join(" "), line1: line1.length > 0 ? line1.join(", ") : null, landmark };
}

// ---- dates and times -------------------------------------------------------------------------------------------
const MONTHS: [RegExp, number][] = [
  ["jan|january|जनवरी|ஜனவரி", 1], ["feb|february|फरवरी|பிப்ரவரி", 2], ["mar|march|मार्च|மார்ச்", 3], ["apr|april|अप्रैल|ஏப்ரல்", 4],
  ["may|मई|மே", 5], ["jun|june|जून|ஜூன்", 6], ["jul|july|जुलाई|ஜூலை", 7], ["aug|august|अगस्त|ஆகஸ்ட்", 8],
  ["sep|sept|september|सितंबर|सितम्बर|செப்டம்பர்", 9], ["oct|october|अक्टूबर|அக்டோபர்", 10], ["nov|november|नवंबर|नवम्बर|நவம்பர்", 11],
  ["dec|december|दिसंबर|दिसम्बर|டிசம்பர்", 12],
].map(([p, n]) => [new RegExp(`^(?:${p})$`, "u"), n as number]);
const monthOf = (w: string) => MONTHS.find(([re]) => re.test(w))?.[1] ?? null;
const MONTH_WORD = String.raw`[a-z\p{L}\p{M}]+`;
const ORD = "(?:st|nd|rd|th)?";
type Found = { day: DayRef[]; slot: (Slot | "any")[]; intents: Intent[]; q: InfoQuestion | null; hedge: boolean };

function takeDatesAndTimes(text: string, f: Found): string {
  let t = text.toLowerCase(); // "Dec", "6PM"
  const cut = (re: RegExp, fn: (m: RegExpExecArray) => boolean) => {
    t = t.replace(re, (...args) => {
      const m = args.slice(0, -2) as unknown as RegExpExecArray;
      return fn(m) ? " " : (m[0] as string);
    });
  };
  cut(new RegExp(String.raw`(?<!\d)(\d{1,2})${ORD}\s*(?:of\s+)?(${MONTH_WORD})`, "gu"), (m) => {
    const month = monthOf(m[2] as string);
    if (!month) return false;
    f.day.push({ kind: "date", day_of_month: Number(m[1]), month });
    return true;
  });
  cut(new RegExp(String.raw`(${MONTH_WORD})\s+(\d{1,2})${ORD}(?!\d)`, "gu"), (m) => {
    const month = monthOf(m[1] as string);
    if (!month) return false;
    f.day.push({ kind: "date", day_of_month: Number(m[2]), month });
    return true;
  });
  cut(/(?<!\d)(\d{1,2})\s*[/-]\s*(\d{1,2})(?:\s*[/-]\s*\d{2,4})?(?!\d)/gu, (m) => {
    const [dd, mm] = [Number(m[1]), Number(m[2])];
    if (dd < 1 || dd > 31 || mm < 1 || mm > 12) return false;
    f.day.push({ kind: "date", day_of_month: dd, month: mm });
    return true;
  });
  cut(new RegExp(String.raw`(?<!\d)(\d{1,2})(?:${ORD}\s*(?:tareekh|tarikh|tarik|तारीख|தேதி)|st|nd|rd|th)(?![\p{L}\p{N}])`, "gu"), (m) => {
    const day_of_month = Number(m[1]);
    if (day_of_month < 1 || day_of_month > 31) return false;
    f.day.push({ kind: "date", day_of_month }); // "23 tareekh", "on 25th"
    return true;
  });
  // Clock times: "after 6pm" is evening, "2 baje" afternoon (section 9.4); Tamil "5 மணிக்கு", "5 manikku" is "at 5".
  cut(/(?:(?:after|before|around|by|at)\s+)?(?<!\d)(\d{1,2})(?:[:.]\d{2})?\s*(am|pm|baje|बजे|மணி(?:க்கு)?|mani(?:kku|ku)?)(?:\s+(?:ke baad|के बाद|se pehle|से पहले))?(?!\p{L})/gu, (m) => {
    const h = Number(m[1]);
    const unit = m[2] as string;
    let slot: Slot | null = null;
    if (unit === "am") slot = h >= 5 && h <= 11 ? "morning" : h === 12 ? "afternoon" : null;
    else if (unit === "pm") slot = h === 12 || (h >= 1 && h <= 4) ? "afternoon" : h >= 5 && h <= 11 ? "evening" : null;
    else slot = h >= 7 && h <= 11 ? "morning" : h === 12 || (h >= 1 && h <= 4) ? "afternoon" : h >= 5 && h <= 6 ? "evening" : null;
    if (!slot) return false;
    f.slot.push(slot);
    return true;
  });
  cut(/(?<!\d)\d{1,3}\s*%(?:\s*off)?/gu, () => {
    f.intents.push("ask_concession");
    return true;
  });
  return t;
}

// ---- negation --------------------------------------------------------------------------------------------------
const NEGATION = wordRe(
  "not|no|never|don't|dont|do not|doesn't|doesnt|didn't|didnt|did not|won't|wont|can't|cant|cannot|isn't|isnt|wasn't|wasnt|nothing|nobody|neither|nor|without|but|however|though|although|instead|except|rather|otherwise|nahi|nahin|nhi|nai|mat|lekin|magar|balki|warna|varna|नहीं|नही|मत|लेकिन|मगर|बल्कि|वरना|ஆனால்|ஆனா|வேண்டாம்|இல்லை|இல்ல",
);
const TAMIL_NEGATIVE = /(?:வில்லை|ாதீர்கள்|ாதீங்க|ாதே)(?![\p{L}\p{M}])/u;
// "House no", "no. 14": a number. "pata nahi" is "don't know"; "nahi liya" tells what happened at the door.
const NOT_NEGATION = /(?:house|flat|plot|h|room|shop|ghar ka)\s+no\b|\bno\s*\.?\s*\d|pata nahi|पता नहीं|nahi liya|नहीं लिया/giu;
// What rules a day or slot out: a negator in its clause ("kal subah nahi", "not in the evening", "except monday").
// Contrast words only end a clause: "Wednesday afternoon instead" is still Wednesday afternoon. "And" doesn't end one:
// in "kal aur parso nahi" the "nahi" rules out both days.
const NEGATOR = wordRe(
  "not|no|never|don't|dont|do not|doesn't|doesnt|didn't|didnt|did not|won't|wont|can't|cant|cannot|isn't|isnt|wasn't|wasnt|nothing|nobody|neither|nor|without|except|nahi|nahin|nhi|nai|mat|नहीं|नही|मत|வேண்டாம்|இல்லை|இல்ல",
);
const CLAUSE = /[,;!?।॥|…\n]+|[.:](?=\s|$)|\s(?:but|however|though|although|instead|rather|otherwise|then|lekin|magar|balki|warna|varna|phir|लेकिन|मगर|बल्कि|वरना|फिर|ஆனால்|ஆனா)(?![\p{L}\p{M}])/giu;
const negates = (clause: string) => {
  const t = prep(clause).replace(NOT_NEGATION, " ");
  NEGATOR.lastIndex = 0;
  return NEGATOR.test(t) || TAMIL_NEGATIVE.test(t);
};

// ---- the parser ------------------------------------------------------------------------------------------------
const STOP_WORDS = new Set(["stop", "unsubscribe", "stop karo", "बंद करो", "நிறுத்து"]);
// Row 20's no-LLM fast path: after trimming punctuation and case, the message IS a stop word.
export const isExactStop = (text: string) => STOP_WORDS.has(prep(text));

// The lexicon over one text: what it finds goes into f; the words it can't explain come back.
function scan(s: string, f: Found): string {
  let rest = prep(takeDatesAndTimes(s, f));
  for (const { re, m } of COMPILED) {
    rest = rest.replace(re, () => {
      if (m.i) f.intents.push(m.i);
      if (m.d) f.day.push(m.d === "weekday" ? { kind: "weekday", weekday: m.wd ?? null } : { kind: m.d });
      if (m.s) f.slot.push(m.s);
      if (m.q) f.q ??= m.q;
      if (m.h) f.hedge = true;
      return " ";
    });
  }
  return rest;
}
const found = (): Found => ({ day: [], slot: [], intents: [], q: null, hedge: false });
const uniqueDays = (ds: DayRef[]) => [...new Map(ds.map((d) => [JSON.stringify(d), d])).values()];
const one = <T>(xs: T[]) => (xs.length === 1 ? xs[0] : undefined);
// "And" ends a clause only before a part with no day or time of its own: in "kal shaam bhej do aur message mat karna"
// the "mat" is about the messages, while in "kal aur parso nahi" the "nahi" rules out both days.
const AND = /\s(?:and|aur|और|மற்றும்)(?![\p{L}\p{M}])/iu;
const timeless = (part: string) => {
  const g = found();
  scan(part, g);
  return g.day.length === 0 && g.slot.length === 0;
};
const byAnd = (clause: string) => {
  const parts = clause.split(AND);
  return [parts.filter((p) => !timeless(p)).join(" "), ...parts.filter(timeless)];
};

export function parse(input: string, opts: { expectAddress?: boolean } = {}): Parsed {
  const text = normalizeDigits(input.slice(0, MAX_CHARS)).normalize("NFC");
  const f = found();
  if (isExactStop(text)) f.intents.push("opt_out"); // "stop" alone is not in the lexicon: "stop the delivery" isn't one

  const pin = takePincode(text);
  const shaped = addressGiven(text, opts.expectAddress);
  const addr = shaped ? takeAddress(pin.text) : { rest: pin.text, line1: null, landmark: null };
  if (f.intents.length > 0) addr.rest = "";
  const rest = scan(addr.rest, f);
  const unexplained = rest.match(/[\p{L}\p{N}]+/gu) ?? [];
  const days = uniqueDays(f.day);
  const slots = [...new Set(f.slot)];
  const intents = new Set(f.intents);
  if (addr.line1 || addr.landmark) intents.add("fix_address");
  if ((days.length > 0 || slots.length > 0) && !intents.has("off_topic")) intents.add("reschedule");
  if (intents.size === 0 && !pin.raw) intents.add("unclear");

  // The best reading is what the bot reads back when no model answers (section 9.2, rule 3), so it holds only a day
  // and a slot the rules are sure of: one of each, from clauses without a negator. A slot alone gets the nearest day,
  // so once a day is named and not kept ("kal subah nahi, shaam ko", "thursday or friday evening") the bot asks.
  let [day, slot] = [one(days), one(slots)];
  const clauses = addr.rest.split(CLAUSE).flatMap(byAnd).filter((c) => /[\p{L}\p{N}]/u.test(c));
  if (clauses.some(negates)) {
    const [kept, out] = [found(), found()];
    for (const c of clauses) scan(c, negates(c) ? out : kept);
    day = one(uniqueDays(kept.day));
    slot = one([...new Set(kept.slot)]);
  }
  if (!day && days.length > 0) slot = undefined;
  const negText = prep(text).replace(NOT_NEGATION, " ");
  const result: Parsed = {
    language: TAMIL.test(text) ? "ta" : DEVANAGARI.test(text) ? "hi" : /[a-z]/iu.test(text) ? "en" : "unclear",
    intents: [...intents],
    day: day ?? { kind: "none" },
    slot: slot ?? "none",
    address: { line1: addr.line1, landmark: addr.landmark },
    info_question: f.q,
    gloss_en: "",
    confidence: 1,
    pincode: pin.pincode,
    pincodeProblem: pin.problem,
    pincodeRaw: pin.raw,
    complete: unexplained.length === 0 && days.length <= 1 && slots.length <= 1,
    negation: NEGATION.test(negText) || TAMIL_NEGATIVE.test(negText),
    hedge: f.hedge,
  };
  NEGATION.lastIndex = 0;
  if (!result.complete) result.confidence = 0.5;
  result.gloss_en = gloss(result);
  return result;
}

// The desk's English line when the parser handled a message alone (section 9.2, rule 1).
const SAY: Partial<Record<Intent, string>> = {
  reschedule: "wants the delivery",
  fix_address: "gives an address",
  pay_online: "wants to pay online",
  refuse: "doesn't want it / return it",
  never_ordered: "says they never ordered it",
  confirm: "says yes",
  reject_proposal: "says no",
  opt_out: "asks us to stop messaging",
  abuse: "abusive message",
  ask_concession: "asks for a discount or refund",
  off_topic: "off-topic",
  ask_order_info: "asks about the order",
  ask_human: "asks for a person",
  wrong_person: "says wrong person or number",
  already_received: "says already received",
  already_paid: "says already paid",
  parcel_problem: "reports a problem with the parcel",
  courier_never_came: "says the courier never came",
  unclear: "unclear",
};
export function gloss(r: Pick<Parsed, "intents" | "day" | "slot" | "address" | "pincode">): string {
  const parts = r.intents.map((i) => SAY[i] ?? i);
  const when = [r.day.kind !== "none" ? r.day.kind.replace(/_/gu, " ") : "", r.slot !== "none" ? r.slot : ""].filter(Boolean).join(" ");
  if (when) parts.push(when);
  const where = [r.address.line1, r.address.landmark && `near ${r.address.landmark}`, r.pincode].filter(Boolean).join(", ");
  if (where) parts.push(where);
  return parts.join("; ");
}
