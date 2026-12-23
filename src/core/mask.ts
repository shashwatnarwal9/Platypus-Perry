// Section 11.1: nothing that identifies a customer reaches the LLM. Always masked: phones, emails, UPI ids, runs of
// 4+ digits, the customer's name, phone and address as the TMS knows them, names on a bundled list, and whatever
// follows "my name is". In address mode only allow-listed words survive; every other token becomes a numbered
// placeholder, and the model's address spans are mapped back on our side (unmask), or rejected.
// Known limit: outside address mode a name needs a sign to be caught (on our list, a capital mid-sentence, the TMS
// name in any script, or a cue such as "bol raha hoon"). A rare name with none, in lower case or in Hindi or Tamil
// script, passes through.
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
    "दिसम्बर ஜனவரி பிப்ரவரி மார்ச் ஏப்ரல் மே ஜூன் ஜூலை ஆகஸ்ட் செப்டம்பர் அக்டோபர் நவம்பர் டிசம்பர் am pm baje बजे மணி " +
    "tareekh tarikh tarik तारीख தேதி").split(" "),
);
// ponytail: a bundled list of common Indian first names and surnames, not a name model. Names that are also words
// the parser reads (das = ten) are left out by the VOCAB filter or by hand.
const NAMES = new Set(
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

const lower = (s: string) => s.toLowerCase().replace(/\u093C/gu, "");
const TOKEN = /[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N}'’/-]*/gu;
const NAME_LEAD = /(?:my name is|myself|this is|mera naam|मेरा नाम|என் பெயர்)\s*$/iu;
// Right after these, a word is a name even when it is also a lexicon word ("velli" is Friday in Tamil). After "this
// is" and "myself" a lexicon word stays: "collect it myself tomorrow".
const NAME_SAID = /(?:my name is|mera naam|मेरा नाम|என் பெயர்)\s*$/iu;

// Hindi and Tamil have no capitals and NAMES is Latin, so a name there is caught by one of three signs: it has the
// consonant outline of a TMS name part ("राहुल", "ராகுல்" for Rahul), it stands just before "bol raha hoon",
// "பேசுறேன்" or "speaking", or it follows "mere bhai" (or another relative) with "ne", "ko" and the like after it.
// ponytail: cue words and a coarse sound map, not a name model; a name with no sign around it still passes.
const OUTLINE: Record<string, string> = {};
for (const [c, units] of Object.entries({
  s: "chh ch jh j z sh s श ष स च छ ज झ ச ஜ ஸ ஷ",
  k: "kh gh k g q c h क ख ग घ ह க ஹ",
  t: "th dh t d ट ठ ड ढ त थ द ध ட த",
  p: "ph bh p b f प फ ब भ ப",
  n: "ng ny n ङ ञ ण न ं ँ ங ஞ ண ந ன",
  m: "m म ம",
  y: "y य ய",
  r: "r र ऱ ृ ऋ ர ற",
  l: "l ल ळ ல ள ழ",
  v: "w v व வ",
}))
  for (const u of units.split(" ")) OUTLINE[u] = c;
// Vowels drop out and repeats merge: rahul, राहुल and ராகுல் are all "rkl".
const outline = (w: string) =>
  (w.match(/chh|[cjskgtdpb]h|n[gy]|./gsu) ?? []).map((u) => OUTLINE[u] ?? "").join("").replace(/(.)\1+/gu, "$1");
const NATIVE = /[\u0900-\u097F\u0B80-\u0BFF]/u; // Devanagari, Tamil
// Words that sit next to the cues and are never names (those the parser reads are skipped anyway).
const STOP = new Set(
  ("main mai me mein mera meri mere hum ham aap tum woh wo vo yeh ye ne ko ka ki ke se par pe hi bhi to aur ya kya ji " +
    "haan han nahi nhi na mat sahab sir madam i i'm im am is are was this that the a an my your who he she it we you " +
    "kon kuch sach jhooth jhoot jo from मैं में मेरा मेरी मेरे हम आप तुम वह वो यह ये ने को का की के से पर ही भी तो और " +
    "या क्या जी हाँ हां नहीं ना मत कुछ सच झूठ जो நான் நாங்க நாங்கள் நீ நீங்க நீங்கள் என் என்னுடைய உங்க உங்கள் அவர் " +
    "அவன் அவள் இது அது தான் யார் ஆமா ஆம் இல்லை சார்").split(" "),
);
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

  const allow = new Set([...VOCAB, ...GENERIC, ...[known.brand, known.item].flatMap((s) => (s ? lower(s).split(/\s+/u) : []))]);
  const nameParts = new Set((known.name ?? "").split(/\s+/u).filter((w) => w.length > 1).map(lower));
  const addrParts = new Set(
    [known.line1, known.landmark]
      .flatMap((s) => (s ? lower(s).match(TOKEN) ?? [] : []))
      .filter((w) => w.length > 2 && !GENERIC.has(w)),
  );

  // The name cues, found first: their offsets are the ones the replace below sees.
  const free = (w: string) => !STOP.has(w) && !allow.has(w) && !/\d/u.test(w);
  const outlines = new Set([...nameParts].map(outline).filter((o) => o.length > 1));
  const nativeName = (w: string) => NATIVE.test(w) && free(w) && outlines.has(outline(w));
  const toks = [...t.matchAll(TOKEN)].map((m) => ({ w: lower(m[0]), at: m.index, end: m.index + m[0].length }));
  const tk = (i: number) => toks[i] ?? { w: "", at: t.length, end: t.length };
  const ws = (i: number) => i >= 0 && i + 1 < toks.length && /^\s+$/u.test(t.slice(tk(i).end, tk(i + 1).at)); // only spaces to the next token
  const cued = new Set<number>();
  toks.forEach(({ w }, i) => {
    if (SPEAK.has(w) || (ws(i) && SPEAK.has(`${w} ${tk(i + 1).w}`)))
      for (let j = i - 1; j >= i - 2 && ws(j) && free(tk(j).w); j--) cued.add(tk(j).at);
    if (POSS.has(w) && ws(i) && KIN.has(tk(i + 1).w) && ws(i + 1) && ws(i + 2) && free(tk(i + 2).w) && KIN_AFTER.has(tk(i + 3).w))
      cued.add(tk(i + 2).at);
  });

  let nameNext = 0;
  t = t.replace(TOKEN, (tok, at: number, whole: string) => {
    if (tok.startsWith("⟦") || /^(?:EMAIL|PHONE|PIN|NAME|N|W)\d+$/u.test(tok)) return tok;
    const before = whole.slice(0, at);
    if (NAME_LEAD.test(before)) nameNext = 2;
    const w = lower(tok);
    const isName = nameNext > 0 && (NAME_SAID.test(before) || !VOCAB.has(w));
    nameNext = isName ? nameNext - 1 : 0;
    if (/\d/u.test(tok)) {
      const digits = tok.replace(/\D/gu, "");
      if (addressMode) return /^\d{5,7}$/u.test(tok) ? ph("PIN", tok) : ph("N", tok);
      return digits.length >= 4 ? ph("N", tok) : tok;
    }
    if (isName || NAMES.has(w) || nameParts.has(w) || cued.has(at) || nativeName(w)) return ph("NAME", tok);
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
