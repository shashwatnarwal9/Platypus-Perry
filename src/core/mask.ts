// Section 11.1: nothing that identifies a customer reaches the LLM. Always masked: phones, emails, UPI ids, runs of
// 4+ digits, the customer's name, phone and address as the TMS knows them, Latin names on a bundled list, and the name
// after "my name is" (up to two words). In address mode only allow-listed words survive; every other token becomes a
// numbered placeholder, and the model's address spans are mapped back on our side (unmask), or rejected.
// Known limit: outside address mode a name needs a sign to be caught: on our list, a capital mid-sentence, a cue such
// as "bol raha hoon", or the TMS name written in Hindi or Tamil script, which is matched by sound. That match leaves
// out names of one consonant (Asha, Uma, Sai) and misses a spelling whose sounds differ from the Latin one: Tamil ட்ச
// for ksh (லட்சுமி, மீனாட்சி), a Bengali u or e for Hindi's a (दत्ता for Dutta, सहगल for Sehgal), घोष for Ghose,
// मोहम्मद for Mohammed. A rare name with no sign, in lower case or in Hindi or Tamil script, passes through.
import { normalizeDigits } from "./lang.js";
import { addressShaped, VOCAB } from "./parse.js";

export interface Known {
  name?: string;
  phone?: string;
  line1?: string;
  landmark?: string | null;
  pincode?: string;
  brand?: string;
  item?: string;
}
export interface Masked {
  masked: string;
  spans: Record<string, string>; // placeholder -> original
  addressMode: boolean;
  clean: boolean; // false: something PII-like survived; don't send it
}

// Generic address words kept in address mode (alongside the parser's vocabulary): they say what a part is, not where.
const GENERIC = new Set(
  ("flat house plot sector sec lane road rd street st nagar colony apartment apartments apts cross main block floor tower " +
    "building bldg society phase layout extension extn enclave vihar puram gali mohalla chowk marg wing villa residency " +
    "complex quarters near nr opp opposite behind beside next front landmark pincode pin code no number temple school atm " +
    "bank hospital market mall station metro bus stop park church mosque masjid mandir office post college petrol pump shop " +
    "store garden ground circle gate ke paas pass saamne samne peeche piche mumbai delhi bengaluru bangalore chennai " +
    "coimbatore hyderabad pune lucknow patna jaipur kolkata के पास सामने पीछे मकान गली फ्लैट सेक्टर मोहल्ला नंबर मंदिर " +
    "स्कूल पिनकोड அருகில் அருகே பக்கத்தில் எதிரில் pakkathula pakkathil pakkathile ethirla ethire arugil aruge வீடு தெரு நகர் சாலை கோவில் பள்ளி எண் பின்கோடு " +
    // dates and clock times the parser reads by regex, not from its lexicon
    "jan feb mar apr may jun jul aug sep sept oct nov dec january february march april june july august september " +
    "october november december जनवरी फरवरी मार्च अप्रैल मई जून जुलाई अगस्त सितंबर सितम्बर अक्टूबर नवंबर नवम्बर दिसंबर " +
    "दिसम्बर ஜனவரி பிப்ரவரி மார்ச் ஏப்ரல் மே ஜூன் ஜூலை ஆகஸ்ட் செப்டம்பர் அக்டோபர் நவம்பர் டிசம்பர் am pm baje बजे மணி மணிக்கு " +
    "tareekh tarikh tarik तारीख தேதி").split(" "),
);
// Known limit: a bundled list of common Indian first names and surnames, not a name model. Names that are also words
// the parser reads (das = ten) are left out by the VOCAB filter or by hand.
export const NAMES = new Set(
  ("aarav aarti abdul abhishek aditi aditya ajay akash akshay alok aman amit amita amrita anand ananya anil anita anitha " +
    "anjali ankit ankita anupam anushka arjun arun aruna arvind asha ashok ashwin ayesha balaji bharat bhavna chetan deepa " +
    "deepak devendra dhruv divya farhan fatima ganesh gaurav gayathri geeta gita gopal govind gurpreet harish harpreet " +
    "harsh hema imran isha ishaan jaspreet jaya jyoti kabir kajal kamal karan karthik karthikeyan kavita kavitha kavya " +
    "kiran komal krishna kunal lakshmi lakshmanan lata madhu mahesh manish manoj manpreet meena meenakshi meera mohammad " +
    "mohammed mohan mohit mukesh murali murugan nandini naveen neha nikhil nisha nitin pallavi pankaj pooja pradeep prakash " +
    "pranav prashant priya priyanka rahul raj rajesh rajiv rakesh ramesh ramya rani ravi rekha revathi ritu rizwan rohan " +
    "rohini rohit rupali sachin sahil sakshi salman sameer sana sanjana sanjay sapna saravanan sarita seema selvi senthil " +
    "shalini shankar sharmila shilpa shreya shweta siddharth simran sneha sonia srinivas sudha suganya sunil sunita suresh " +
    "swati tanvi tanya tarun uma usha varun venkatesh vijay vikas vikram vinay vinod vishal yash zainab zoya " +
    "sharma verma gupta singh kumar patel shah mehta joshi agarwal aggarwal bansal jain iyer iyengar nair menon pillai " +
    "reddy rao naidu chowdhury choudhary dutta ghosh bose banerjee chatterjee mukherjee roy khan ansari qureshi shaikh " +
    "sheikh siddiqui mishra tiwari pandey dubey shukla tripathi yadav chauhan rathore thakur bhatt desai kulkarni deshpande " +
    "patil pawar jadhav shinde naik kapoor khanna malhotra arora sethi bajaj saxena srivastava sinha prasad mathur bhatia " +
    "gill sandhu dhillon murthy krishnan subramanian raman natarajan sundaram ramachandran chandran kannan rajan shetty " +
    "hegde kamath fernandes dsouza pinto").split(" "),
);
for (const w of VOCAB) NAMES.delete(w);

const lower = (s: string) => s.toLowerCase().replace(/\u093C/gu, "").replace(/['’]s$/u, ""); // rahul's is rahul
// A Latin name with ji, bhai or ben, a Tanglish ending or a possessive s on it: rahulji, sureshkitta, rahuls, raviyum,
// ravikkaga. Every split is tried, since the name may end in the ending's first letter (madhukku, karthikku), and a glide
// may come before an ending that starts with a vowel (meenavukku, raviyoda). Only a name in what is left counts. Not the
// object ending (rahulai, meenava): a bare a or ai takes words (khana is Khan's, karthikai the month is Karthik's).
const ENDINGS = ["ji", "bhai", "ben", "kitta", "kitte", "kita", "ukku", "uku", "kku", "ku", "idam", "oda", "odu", "um", "ukkum", "ukum",
  "kkum", "kum", "ukkaga", "ukaga", "kkaga", "kaga", "s"];
const stems = (w: string) =>
  ENDINGS.filter((e) => w.length > e.length + 1 && w.endsWith(e)).flatMap((e) => {
    const s = w.slice(0, -e.length).replace(/-$/u, ""); // rahul-ji
    return /^[aeiou]/u.test(e) ? [s, s.replace(/[vy]$/u, "")] : [s];
  });
const TOKEN = /[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N}'’/-]*/gu;
const NAME_LEAD = /(?:my name is|myself|this is|mera naam|मेरा नाम|என் பெயர்)\s*$/iu;
// Right after these, a word is a name even when it is also a lexicon word ("velli" is Friday in Tamil). After "this
// is" and "myself" a lexicon word stays: "collect it myself tomorrow".
const NAME_SAID = /(?:my name is|mera naam|मेरा नाम|என் பெயர்)\s*$/iu;

// Hindi and Tamil have no capitals and NAMES is Latin, so a name there is caught by one of three signs: it sounds like
// a TMS name part (राहुल, ராகுல் for Rahul), it stands just before "bol raha hoon", "பேசுறேன்" or "speaking", or it
// follows "mere bhai" (or another relative) with "ne", "ko" and the like after it.
// "Sounds like": each Latin name part becomes a pattern over the word's sound key in that script. Devanagari has a
// letter for each consonant Latin spells, so its key keeps k, kh, g, gh and h apart (t and d, s and sh, ch and j too);
// Tamil has one letter for k, g and h (t and d, s and j, p and b), so its key merges them. Both keys keep the vowels,
// which tell करना from Karan and நாளை from Anil.
// Known limit: cue words and a sound key, not a name model; a name with no sign around it still passes.
const VOWEL = /^[aeiou]/u;
// Latin units map to a pattern, script letters to the key letter that pattern matches. ड़ and ढ़ (key R) are written r
// in Latin (Arora, अरोड़ा) or d (Hegde, हेगड़े); ग़ (key X) is gh or g (Ghulam, ग़ुलाम), and gh is ग too, since the nukta
// is often left out (गुलाम); x is क्ष or क्स (Laxmi, Saxena).
const DEVA: Record<string, string> = {};
const TAML: Record<string, string> = {};
for (const [map, table] of [
  [DEVA, { k: "k q c क", K: "kh ख", "[gX]": "g", g: "ग", "[gGX]": "gh", G: "घ", X: "\u095A", h: "h ह", c: "ch chh च छ", j: "j jh z ज झ", s: "s स",
    S: "sh श ष", t: "t th ट ठ त थ", "[dR]": "d dh", d: "ड ढ द ध", R: "\u095C", p: "p प", F: "ph f फ", b: "b ब",
    B: "bh भ", n: "n ण न ं ँ ङ ञ", m: "m म", y: "y य", "[rR]": "r", r: "र ऱ", l: "l zh ल ळ", v: "v w व", "k[sS]": "x",
    rI: "ृ ऋ", a: "अ", "[aA]?": "a", A: "aa आ ा", I: "i ee ii इ ई ि ी", U: "u oo uu उ ऊ ु ू", E: "e ए ऐ े ै ॅ",
    O: "o au ओ औ ऑ ो ौ ॉ", "(?:E|[aA]?I|[aA]?y[aA]?)": "ai", "(?:E|a)?": "er" }],
  [TAML, { k: "k q c kh g gh h க ஹ", s: "s sh ch chh j jh z ச ஜ ஸ ஷ ஶ", t: "t th d dh ட த", p: "p ph f b bh ப",
    n: "n ங ஞ ண ந ன", m: "m ம", y: "y ய", r: "r ர ற", l: "l zh ல ள ழ", v: "v w வ", ks: "x", A: "a aa அ ஆ ா",
    I: "i ee ii இ ஈ ி ீ", U: "u oo uu உ ஊ ு ூ", E: "e எ ஏ ெ ே", O: "o ஒ ஓ ொ ோ", "Ay[AU]?": "ai", Ay: "ஐ ை", AU: "au ஔ ௌ",
    "[EA]": "er" }],
] as const)
  for (const [k, units] of Object.entries(table)) for (const u of units.split(" ")) map[u] = k;
const units = (w: string) => w.match(/chh|[cjskgtdpbz]h|aa|ee|ii|oo|uu|ai|au|./gsu) ?? [];
// Latin spellings: a final y is a vowel after a consonant (Reddy, ரெட்டி) and silent or not after e (Pandey: पांडे,
// पाण्डेय); a final e after o or qu is silent (Bose, बोस; Kishore, கிஷோர்; Haque, हक़); gn and jn are gy in Hindi
// (Pragnya and Prajna, प्रज्ञा) and gn is ஞ in Tamil (Gnanavel, ஞானவேல்). Singh ends in h (सिंह); sr is shr (Srinivas,
// श्रीनिवास); qu before a vowel is k (Siddiqui, सिद्दीकी); ou and ow before a consonant are au (Choudhary, चौधरी; Sowmya,
// சௌம்யா); ei is e (Sheikh, शेख); ai may be a and y (Nair, नायर), and Tamil may put u after the y (Naidu, நாயுடு).
const spell = (p: string) =>
  [...new Set([p, p.replace(/ey$/u, "e"), p.replace(/(o[^aeiou]|qu)e$/u, "$1").replace(/que?$/u, "k"), p.replace(/[gj]ny?/gu, "gy"), p.replace(/^gn/u, "n")])].map((s) =>
    units(s.replace(/(?<![aeiou])y$/u, "i").replace(/ngh$/u, "nh").replace(/^sr/u, "shr").replace(/qu(?=[aeiou])/gu, "k").replace(/o[uw](?![aeiou])/gu, "au").replace(/ei/gu, "e")),
  );
// A Latin name part's pattern in one script; null for a name of one consonant (Asha, Uma), which matches too many
// words. Repeated consonants count once (Reddy, रेड्डी). Between two consonants the script may write a vowel that
// Latin leaves out: Hindi's unwritten a (रजनीश for Rajnish), Tamil's i or u (பிரியா for Priya, கிருஷ்ணா for Krishna).
// An e before r may be that unwritten a (वर्मा for Verma, सुरिंदर for Surinder). A first vowel is written in the script
// too (अमन for Aman, not मन), and both scripts write a glide between two vowels (सानिया, சானியா for Sania).
const pattern = (us: string[], map: Record<string, string>, gap: string, tail: string) => {
  let re = "";
  let consonants = 0;
  us.forEach((u, i) => {
    const prev = us[i - 1] ?? "a";
    const next = us[i + 1] ?? "";
    if (VOWEL.test(u)) {
      const v = map[u === "e" && next === "r" ? "er" : u] ?? "";
      re += i === 0 && v === "[aA]?" ? "[aA]" : v;
      if (VOWEL.test(next)) re += /^[ie]/u.test(u) ? "y?" : /^[ou]/u.test(u) ? "v?" : "";
    } else if (map[u] && map[u] !== map[prev]) {
      re += (VOWEL.test(prev) ? "" : gap) + map[u];
      consonants++;
    }
  });
  return consonants > 1 ? new RegExp(`^${re.replace(/(\[IU\]\?r)I/gu, "$1[IU]")}${tail}$`, "u") : null;
};
// Tamil also drops a final h (சிங், ஷா) and puts case endings on the name itself: ராமனுக்கு ("to Raman"), ராமன்கிட்ட,
// சுகன்யாவிடம், ராமனோட. Not the object ending ை: Dev with it is தேவை ("need"), Vel is வேலை ("work"). After a name
// ending in k, the ending's k is the name's (கார்த்திக்கு, கார்த்திக்கிட்ட).
const CASE = "(?:(?:[vy]?U)?kU|kIt[AE]|[vy]?ItAm|[vy]?OtA)?";
const CASE_K = "(?:(?:[vy]?U)?k?U|k?It[AE]|[vy]?ItAm|[vy]?OtA)?";
const DEVANAGARI = /[\u0900-\u097F]/u;
const TAMIL = /[\u0B80-\u0BFF]/u;
// A script word's key: a consonant carries the inherent a unless a vowel sign or the virama (pulli) follows it, and
// Hindi drops it at the end of a word. Hindi writes a nasal before p, b or m for an m (अंबिका, Ambika), and ज्ञ is
// said gy (ज्ञान, Gyan). The key is taken before the nukta goes: ड़ is not ड.
const keyOf = (cs: string[], map: Record<string, string>) => cs.map((c) => map[c] ?? "").join("").replace(/(.)\1+/gu, "$1");
const devaKey = (w: string) => {
  const cs = [...w.replace(/[डढ]\u093C/gu, "\u095C").replace(/ग\u093C/gu, "\u095A").replace(/\u093C/gu, "").replace(/ज्ञ/gu, "ग्य").replace(/ं(?=[पफबभम])/gu, "म")];
  return keyOf(cs.flatMap((c, i) => (/[\u0915-\u0939\u095A\u095C]/u.test(c) && i < cs.length - 1 && !/[\u093E-\u094D]/u.test(cs[i + 1] ?? "") ? [c, "अ"] : [c])), DEVA);
};
const tamilKey = (w: string) => {
  const cs = [...w];
  return keyOf(cs.flatMap((c, i) => (/[\u0B95-\u0BB9]/u.test(c) && !/[\u0BBE-\u0BCD]/u.test(cs[i + 1] ?? "") ? [c, "அ"] : [c])), TAML);
};
// Words that sit next to the cues, or sound like a name, and are never names (those the parser reads are skipped
// anyway). A name written the same as a word stays a name when the word is rare here (सारा for Sara, ज्ञान for Gyan),
// and becomes a word when the word is one of ours (बदल, "change", for Badal).
const STOP = new Set(
  ("main mai me mein mera meri mere hum ham aap tum woh wo vo yeh ye ne ko ka ki ke se par pe hi bhi to aur ya kya ji " +
    "haan han nahi nhi na mat sahab sir madam i i'm im am is are was this that the a an my your who he she it we you " +
    "kon kuch sach jhooth jhoot jo from kahan kahaan mana paisa paise bas wala wale vala rider मैं में मेरा मेरी मेरे " +
    "हम आप तुम वह वो यह ये ने को का की के से पर ही भी तो और या क्या जी हाँ हां नहीं ना मत कुछ सच झूठ जो कहाँ कहां मना पैसा " +
    "पैसे बस कूरियर वाला वाले राइडर बॉय कमाल खाना रेडी रेडि दस कारण कारन सिम सर सब बॉस पड़ी बड़ी मोड़ चढ़ चढ़ा बदल सीढ़ी पूड़ी सड़ा நான் " +
    "நாங்க நாங்கள் நீ நீங்க நீங்கள் என் என்னுடைய உங்க உங்கள் அவர் அவன் அவள் இது அது தான் யார் ஆமா ஆம் இல்லை சார் பதில் பல " +
    "ரெடி செக் பற்றி").split(" ").map(lower),
);
// Name parts that are also everyday words ("das" is ten): the customer's name only with a capital, a cue or an ending.
// Not stop words, since a stop word also stops the cues ("main reshma das bol rahi hoon").
const COMMON = new Set(["das"]);
const SPEAK = new Set(
  "speaking|this side|bol raha|bol rahi|bol rha|bol rhi|बोल रहा|बोल रही|பேசுறேன்|பேசுகிறேன்|பேசறேன்|பேசுறன்|பேசுரேன்".split("|"),
);
const POSS = new Set("mera mere meri hamara hamare humare मेरा मेरे मेरी हमारा हमारे".split(" "));
const KIN = new Set(
  ("bhai behen bahen behan didi papa mummy mummi maa pati husband wife patni beta beti dost bhabhi chacha chachi mama " +
    "mami भाई बहन दीदी पापा मम्मी माँ मां पति पत्नी बेटा बेटी दोस्त भाभी चाचा चाची मामा मामी").split(" "),
);
// After "mere papa" the next word may be a verb ("lenge"); a name is what takes "ne", "ko" or "ji".
const KIN_AFTER = new Set("ne ko ka ki ke se ji ने को का की के से जी".split(" "));

export function mask(text: string, known: Known, opts: { expectAddress?: boolean } = {}): Masked {
  const spans: Record<string, string> = {};
  const seen = new Map<string, string>();
  const n: Record<string, number> = {};
  const ph = (kind: string, value: string) => {
    const k = `${kind}:${value}`;
    let p = seen.get(k);
    if (!p) {
      n[kind] = (n[kind] ?? 0) + 1;
      p = `⟦${kind}${n[kind]}⟧`;
      seen.set(k, p);
      spans[p] = value;
    }
    return p;
  };
  let t = normalizeDigits(text).normalize("NFC");
  const addressMode = addressShaped(t, opts.expectAddress);
  const phoneDigits = known.phone?.replace(/\D/gu, "").slice(-10);

  t = t.replace(/[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+/gu, (m) => ph("EMAIL", m)); // emails and UPI ids
  t = t.replace(/(?:\+?91[\s-]?)?(?<!\d)\d{5}[\s-]?\d{5}(?!\d)/gu, (m) => ph("PHONE", m));
  if (addressMode) t = t.replace(/(?<!\d)\d{3} \d{3}(?!\d)/gu, (m) => ph("PIN", m)); // "400 021"
  if (phoneDigits) t = t.split(phoneDigits).join(ph("PHONE", phoneDigits));

  const allow = new Set([...VOCAB, ...GENERIC, ...[known.brand, known.item].flatMap((s) => (s ? s.split(/\s+/u).map(lower) : []))]);
  const nameParts = new Set((known.name ?? "").split(/\s+/u).filter((w) => w.length > 1).map(lower));
  const addrParts = new Set(
    [known.line1, known.landmark]
      .flatMap((s) => (s ? (s.match(TOKEN) ?? []).map(lower) : []))
      .filter((w) => w.length > 2 && !GENERIC.has(w)),
  );

  // The name cues, found first: their offsets are the ones the replace below sees.
  const free = (w: string) => !STOP.has(w) && !KIN.has(w) && !allow.has(w) && !/\d/u.test(w);
  const nameable = (w: string) => free(w) || nameParts.has(w); // the customer's own name, even when it is a word too
  const spelt = [...nameParts].flatMap(spell);
  const devaRes = spelt.map((us) => pattern(us, DEVA, "a?", "")).filter((re) => re !== null);
  const tamilRes = spelt
    .map((us) => (us.at(-1) === "h" ? us.slice(0, -1) : us))
    .map((us) => pattern(us, TAML, "[IU]?", TAML[us.at(-1) ?? ""] === "k" ? CASE_K : CASE))
    .filter((re) => re !== null);
  const nativeName = (tok: string) => {
    const w = lower(tok);
    if (!free(w)) return false;
    const [res, key] = DEVANAGARI.test(w) ? [devaRes, devaKey(tok)] : TAMIL.test(w) ? [tamilRes, tamilKey(w)] : [[], ""];
    return res.some((re) => re.test(key));
  };
  // A word that is a name: on the bundled list, a TMS name part, either with an ending, or the TMS name in script. A
  // name part that is also a common word counts only with a capital (or a cue, below), and a word of ours is never split
  // into a name and an ending. Right after the hour, mani is o'clock ("5 manikku"), not Mani's.
  const nameWord = (tok: string, hour: boolean) => {
    const w = lower(tok);
    const open = /^\p{Lu}/u.test(tok) || (free(w) && !COMMON.has(w) && !hour);
    const bs = open ? stems(w) : [];
    return NAMES.has(w) || (nameParts.has(w) && open) || bs.some((s) => NAMES.has(s) || nameParts.has(s)) || nativeName(tok);
  };
  const toks = [...t.matchAll(TOKEN)].map((m) => ({ w: lower(m[0]), at: m.index, end: m.index + m[0].length }));
  const tk = (i: number) => toks[i] ?? { w: "", at: t.length, end: t.length };
  const ws = (i: number) => i >= 0 && i + 1 < toks.length && /^\s+$/u.test(t.slice(tk(i).end, tk(i + 1).at)); // only spaces to the next token
  const cued = new Set<number>();
  toks.forEach(({ w }, i) => {
    if (SPEAK.has(w) || (ws(i) && SPEAK.has(`${w} ${tk(i + 1).w}`)))
      for (let j = i - 1; j >= i - 2 && ws(j) && nameable(tk(j).w); j--) cued.add(tk(j).at);
    if (POSS.has(w) && ws(i) && KIN.has(tk(i + 1).w) && ws(i + 1) && ws(i + 2) && nameable(tk(i + 2).w) && KIN_AFTER.has(tk(i + 3).w))
      cued.add(tk(i + 2).at);
  });

  let nameNext = 0;
  t = t.replace(TOKEN, (tok, at: number, whole: string) => {
    if (tok.startsWith("⟦") || /^(?:EMAIL|PHONE|PIN|NAME|N|W)\d+$/u.test(tok)) return tok;
    const before = whole.slice(0, at);
    if (NAME_LEAD.test(before)) nameNext = 2;
    const w = lower(tok);
    const isName = nameNext > 0 && (NAME_SAID.test(before) || !VOCAB.has(w) || nameParts.has(w));
    nameNext = isName ? nameNext - 1 : 0;
    if (/\d/u.test(tok)) {
      const digits = tok.replace(/\D/gu, "");
      if (addressMode) return /^\d{5,7}$/u.test(tok) ? ph("PIN", tok) : ph("N", tok);
      return digits.length >= 4 ? ph("N", tok) : tok;
    }
    const hour = /^mani(?:kku|ku)?$/u.test(w) && /\d\s*$/u.test(before);
    // A slash or hyphen keeps a token whole ("rahul/priya", "ravi-anna"), so each part is tried as a word too.
    const parts = /[/-]/u.test(tok) ? tok.split(/[/-]/u) : [];
    if (isName || nameWord(tok, hour) || parts.some((p) => nameWord(p, false)) || cued.has(at)) return ph("NAME", tok);
    if (addrParts.has(w)) return ph("W", tok);
    if (addressMode) return allow.has(w) ? tok : ph("W", tok);
    // Outside address mode, a capitalised word mid-sentence that we don't know may be a name or a place.
    const sentenceStart = /(?:^|[.!?।]\s*)$/u.test(before.trimEnd() === "" ? "" : before.replace(/\s+$/u, ""));
    if (!sentenceStart && /^\p{Lu}/u.test(tok) && !allow.has(w)) return ph("W", tok);
    return tok;
  });
  const clean = !/@|\d{4}/u.test(t.replace(/⟦[A-Z]+\d+⟧/gu, ""));
  return { masked: t, spans, addressMode, clean };
}

// A span the model copied from the masked text, with the real values put back. Anything not in the masked text is
// rejected: the model can't have seen it, so it made it up.
export function unmask(span: string, m: Masked): string | null {
  const s = span.trim();
  if (!s || !m.masked.includes(s)) return null;
  return s.replace(/⟦[A-Z]+\d+⟧/gu, (p) => m.spans[p] ?? p);
}
