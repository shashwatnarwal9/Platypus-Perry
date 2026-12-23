import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { mask, NAMES, unmask } from "../../src/core/mask.js";
import { render, TEMPLATE_IDS } from "../../src/core/templates.js";

const known = { name: "Kavya Sharma", phone: "9000000021", line1: "108, Civil Lines", pincode: "400013", city: "Mumbai" };

describe("PII masking before the LLM (section 11.1)", () => {
  it("address mode keeps only allow-listed words and numbers the rest", () => {
    const m = mask("Address galat hai. Flat 302, Shanti Apartments, Sector 21, Reliance Fresh ke paas, pincode 400021", known);
    expect(m.masked).toBe("Address galat hai. Flat ⟦N1⟧, ⟦W1⟧ Apartments, Sector ⟦N2⟧, ⟦W2⟧ ⟦W3⟧ ke paas, pincode ⟦PIN1⟧");
    expect(unmask("⟦W1⟧ Apartments", m)).toBe("Shanti Apartments");
    expect(unmask("Flat ⟦N1⟧, ⟦W1⟧ Apartments, Sector ⟦N2⟧", m)).toBe("Flat 302, Shanti Apartments, Sector 21");
    expect(unmask("⟦W9⟧ Apartments", m)).toBeNull(); // not in the masked text: rejected
    expect(unmask("Shanti Apartments", m)).toBeNull(); // the model can't know it, so it invented it
  });

  it("always masks phones, emails, UPI ids, long numbers and the customer's name", () => {
    const m = mask("This is Kavya, call 98765 43210 or +91-9000000021, mail kavya.s@gmail.com, upi kavya@okaxis, order 123456789", known);
    expect(m.masked).not.toMatch(/\d{4}|Kavya|gmail|okaxis/u);
    expect(mask("mera naam Rohit Verma hai, kal shaam", known).masked).toBe("mera naam ⟦NAME1⟧ ⟦NAME2⟧ hai, kal shaam");
    expect(mask("my name is Zorawar, deliver tomorrow", known).masked).toBe("my name is ⟦NAME1⟧, deliver tomorrow");
    // Gate 3 review, finding 8: a name that is also a lexicon word ("velli" is Friday in Tamil) is still a name here.
    expect(mask("my name is Velli, deliver tomorrow", known).masked).toBe("my name is ⟦NAME1⟧, deliver tomorrow");
    expect(mask("मेरा नाम Sani है, कल शाम", known).masked).toBe("मेरा नाम ⟦NAME1⟧ है, कल शाम");
    expect(mask("I'll collect it myself tomorrow", known).masked).toBe("I'll collect it myself tomorrow"); // not a name lead
    expect(mask("Ask Priya to collect it tomorrow", known).masked).toBe("Ask ⟦NAME1⟧ to collect it tomorrow");
  });

  it("an address word alone is enough for address mode, so a building name never reaches the model", () => {
    const m = mask("nobody came to my flat in shanti apartments yesterday", {});
    expect(m.addressMode).toBe(true);
    expect(m.masked).not.toContain("shanti");
  });

  // Gate 6 second confirmation pass, finding 1: Hindi and Tamil have no capital letters, and our name list is Latin.
  it("a name in Devanagari or Tamil, or a rare one starting a sentence, is masked when something marks it as a name", () => {
    const rahul = { name: "Rahul Verma" };
    // The customer's own name, in their script: it sounds like the TMS name.
    expect(mask("मैं राहुल वर्मा बोल रहा हूँ, मेरे भाई ने ऑर्डर किया था, भेज दीजिए", rahul).masked).toBe("मैं ⟦NAME1⟧ ⟦NAME2⟧ बोल रहा हूँ, मेरे भाई ने ऑर्डर किया था, भेज दीजिए");
    expect(mask("राहुल को दे देना", rahul).masked).toBe("⟦NAME1⟧ को दे देना");
    expect(mask("கார்த்திக் வீட்டில் இல்லை", { name: "Karthik Raman" }).masked).toBe("⟦NAME1⟧ வீட்டில் இல்லை");
    // Anyone's name, next to "… speaking" or after "my brother" and the like.
    expect(mask("நான் கார்த்திக் பேசுறேன்", known).masked).toBe("நான் ⟦NAME1⟧ பேசுறேன்");
    expect(mask("Gurmeet bol raha hoon, kal shaam bhej do", known).masked).toBe("⟦NAME1⟧ bol raha hoon, kal shaam bhej do");
    expect(mask("मेरे भाई सुरेश ने मंगवाया था", known).masked).toBe("मेरे भाई ⟦NAME1⟧ ने मंगवाया था");
    expect(mask("mere bhai gurmeet ne order kiya tha", known).masked).toBe("mere bhai ⟦NAME1⟧ ne order kiya tha");
  });

  // Third confirmation pass: spellings the sound match missed, and common words it took for names.
  it("the TMS name's sound survives a final y, ng and ny, and a Tamil case ending", () => {
    expect(mask("पांडे जी घर पर नहीं थे, कल शाम भेज दो", { name: "Ravi Pandey" }).masked).toBe("⟦NAME1⟧ जी घर पर नहीं थे, कल शाम भेज दो");
    expect(mask("दुबे जी को दे देना", { name: "Amit Dubey" }).masked).toBe("⟦NAME1⟧ जी को दे देना");
    expect(mask("ரெட்டி வீட்டில் இல்லை", { name: "Suresh Reddy" }).masked).toBe("⟦NAME1⟧ வீட்டில் இல்லை");
    expect(mask("संगीता घर पर नहीं है", { name: "Sangeeta Rao" }).masked).toBe("⟦NAME1⟧ घर पर नहीं है");
    expect(mask("अनन्या को दे देना", { name: "Ananya Iyer" }).masked).toBe("⟦NAME1⟧ को दे देना");
    expect(mask("ராமனுக்கு கொடுங்கள்", { name: "Karthik Raman" }).masked).toBe("⟦NAME1⟧ கொடுங்கள்");
    expect(mask("சுகன்யாவுக்கு கொடுங்கள்", { name: "Suganya Raman" }).masked).toBe("⟦NAME1⟧ கொடுங்கள்"); // after the glide வ்
    expect(mask("सिंह जी घर पर नहीं हैं", { name: "Harpreet Singh" }).masked).toBe("⟦NAME1⟧ जी घर पर नहीं हैं");
  });

  it("the sound key allows the vowels each script writes and Latin leaves out, and the other way round", () => {
    const masks = (w: string, name: string) => mask(`${w} घर पर नहीं है`, { name }).masked.startsWith("⟦NAME");
    for (const [w, name] of [
      ["वर्मा", "Ankit Verma"], // Latin e for Hindi's unwritten a, no cue needed
      ["रजनीश", "Rajnish Rao"], // and the a Latin drops
      ["पाण्डेय", "Ravi Pandey"], // the y kept
      ["श्रीनिवास", "Srinivas Rao"], // sr is shr
      ["नायर", "Divya Nair"], // ai is a and y
      ["अंबिका", "Ambika Das"], // a nasal before b is an m
      ["பிரியா", "Priya Raman"], // Tamil's vowel inside a cluster
      ["கிருஷ்ணா", "Krishna Rao"],
      ["சானியா", "Sania Mirza"], // the glide between two vowels
    ] as const)
      expect(masks(w, name), `${w} for ${name}`).toBe(true);
  });

  it("words that sound like a name part, or sit before \"bol raha\", stay when they are ordinary words", () => {
    expect(mask("मेरा पार्सल कहाँ है?", { name: "Imran Khan" }).masked).toBe("मेरा पार्सल कहाँ है?");
    expect(mask("उसने लेने से मना कर दिया", { name: "Meena Das" }).masked).toBe("उसने लेने से मना कर दिया");
    expect(mask("पैसा तैयार है, बस कल भेज दो", { name: "Pooja Shah" }).masked).toBe("पैसा तैयार है, बस कल भेज दो");
    expect(mask("कूरियर वाला बोल रहा था कि घर पर कोई नहीं था", known).masked).toBe("कूरियर वाला बोल रहा था कि घर पर कोई नहीं था");
    // Hindi script keeps k, g and h (and t and d, s and sh) apart, so Rekha is not रहा and Akash is not कैसा.
    expect(mask("मैं बोल रहा हूँ, कैसा चल रहा है?", { name: "Rekha Akash" }).masked).toBe("मैं बोल रहा हूँ, कैसा चल रहा है?");
    // In Tamil a long word starts with a name only with a case ending after it, and common words stay.
    expect(mask("நான் தேர்ந்தெடுத்தேன், மெட்ரோவில் வருகிறேன்", { name: "Tarun Mathur" }).masked).toBe("நான் தேர்ந்தெடுத்தேன், மெட்ரோவில் வருகிறேன்");
    expect(mask("இந்த பார்சல் ஆனால் நாளை வேண்டும்", { name: "Anitha Anil" }).masked).toBe("இந்த பார்சல் ஆனால் நாளை வேண்டும்");
    // The vowels tell them apart: करना is not Karan, मन is not Aman (whose first vowel Hindi writes), साथ is not Sita.
    for (const [t, name] of [
      ["आज मत करना, कल डिलीवरी करें", "Karan Kiran"],
      ["ठीक है मान लिया, मन नहीं था", "Aman Gupta"],
      ["साथ में पैसे दूँगा", "Sita Sethi"],
      ["தேவை இல்லை, நாளை வேண்டாம்", "Dev Anand"], // Dev with the object ending would be தேவை, "need"
    ] as const)
      expect(mask(t, { name }).masked, t).toBe(t);
  });

  // Fourth confirmation pass: Latin spellings the sound key still read wrong, and words it took for names.
  it("the sound key reads ou, ow, ei, a silent e, qu, x, ड़, ज्ञ and gn the way each script writes them", () => {
    for (const [t, name, w] of [
      ["चौधरी जी घर पर नहीं हैं", "Ramesh Choudhary", "चौधरी"], // ou and ow are au
      ["कौशिक जी घर पर नहीं हैं", "Koushik Roy", "कौशिक"],
      ["சௌம்யா வீட்டில் இல்லை", "Sowmya Raman", "சௌம்யா"],
      ["கௌதம் வீட்டில் இல்லை", "Gowtham Raj", "கௌதம்"],
      ["शेख साहब घर पर नहीं हैं", "Imran Sheikh", "शेख"], // ei is e
      ["ஷேக் வீட்டில் இல்லை", "Imran Sheikh", "ஷேக்"],
      ["बोस बाबू घर पर नहीं हैं", "Ritu Bose", "बोस"], // a final e after o is silent
      ["கிஷோர் வீட்டில் இல்லை", "Kishore Kumar", "கிஷோர்"],
      ["राठौर जी कल मिलेंगे", "Vikram Rathore", "राठौर"],
      ["सिद्दीकी साहब का पार्सल कल भेज दो", "Imran Siddiqui", "सिद्दीकी"], // qu is k
      ["सक्सेना जी का पार्सल कल भेज दो", "Amit Saxena", "सक्सेना"], // x is ks as well as क्ष
      ["अरोड़ा जी कल मिलेंगे", "Neha Arora", "अरोड़ा"], // ड़ is an r
      ["राठौड़ जी कल मिलेंगे", "Vikram Rathore", "राठौड़"],
      ["हेगड़े जी कल मिलेंगे", "Ravi Hegde", "हेगड़े"], // or a d
      ["ज्ञान जी घर पर नहीं", "Gyan Prakash", "ज्ञान"], // ज्ञ is gy
      ["प्रज्ञा घर पर नहीं है", "Pragya Jain", "प्रज्ञा"],
      ["ஞானவேல் வீட்டில் இல்லை", "Gnanavel Murugan", "ஞானவேல்"], // gn is ஞ
      ["நாயுடு வீட்டில் இல்லை", "Suresh Naidu", "நாயுடு"], // Tamil writes a u after ai's y
      ["सारा का पार्सल कल भेज दो", "Sara Khan", "सारा"], // also "all", but it is how Sara is written
      ["rahul's brother will take it tomorrow", "Rahul Verma", "rahul"], // a possessive
      ["Rahul’s brother will take it tomorrow", "Rahul Verma", "Rahul"],
    ] as const)
      expect(mask(t, { name }).masked, `${w} for ${name}`).not.toContain(w);
    expect(mask("mary's brother will take it", { line1: "Mary's Church Road" }).masked).toBe("⟦W1⟧ brother will take it");
  });

  // Fifth confirmation pass.
  it("a name with ji, a Tanglish ending or a bare possessive s on it, and -que, ग़ and jn spellings, are masked", () => {
    for (const [t, name, w] of [
      ["rahulji ko de dena", "Rahul Verma", "rahul"],
      ["rahul-ji ko de dena", "Rahul Verma", "rahul"],
      ["naalaiku sureshkitta kudunga", "Suresh Kumar", "suresh"],
      ["rahuls brother will take it tomorrow", "Rahul Verma", "rahul"],
      ["सिद्दीक़ साहब का पार्सल कल भेज दो", "Imran Siddique", "सिद्दीक़"], // the e after qu is silent
      ["हक़ साहब घर पर नहीं हैं", "Anwarul Haque", "हक़"],
      ["ग़ुलाम साहब घर पर नहीं हैं", "Ghulam Nabi", "ग़ुलाम"], // ग़ is written gh
      ["ग़नी साहब घर पर नहीं हैं", "Abdul Ghani", "ग़नी"],
      ["प्रज्ञा घर पर नहीं है", "Prajna Rao", "प्रज्ञा"], // ज्ञ is written jn too
    ] as const)
      expect(mask(t, { name }).masked, `${w} for ${name}`).not.toContain(w);
    expect(mask("naalaiku sureshkitta kudunga", { name: "Suresh Kumar" }).masked).toBe("naalaiku ⟦NAME1⟧ kudunga");
  });

  // Sixth confirmation pass.
  it("a Tanglish ending after a glide or the name's own u or k, a k-final name in Tamil script, and ग for gh are masked", () => {
    for (const [t, name, w] of [
      ["meenavukku kudunga", "Meena Das", "meena"], // the glide before an ending that starts with a vowel
      ["raviyoda parcel", "Ravi Kumar", "ravi"],
      ["madhukku kudunga", "Madhu Sharma", "madhu"], // the name's own u, then kku
      ["karthikku kudunga", "Karthik Raman", "karthik"], // the name's own k, then ku
      ["sureshuku kudunga", "Suresh Kumar", "suresh"],
      ["sureshkitte kudunga", "Suresh Kumar", "suresh"],
      ["கார்த்திக்கு கொடுங்க", "Karthik Raman", "கார்த்திக்கு"], // the name's k and the ending's are one letter
      ["கார்த்திக்கிட்ட கொடுங்க", "Karthik Raman", "கார்த்திக்கிட்ட"],
      ["அசோக்கு கொடுங்க", "Ashok Kumar", "அசோக்கு"],
      ["गुलाम साहब घर पर नहीं हैं", "Ghulam Nabi", "गुलाम"], // ग़ typed without its nukta
    ] as const)
      expect(mask(t, { name }).masked, `${w} for ${name}`).not.toContain(w);
    for (const t of ["ammavukku kudunga, naalaikku enakku theriyum", "கார்த்திகை மாதம் வரை"]) expect(mask(t, { name: "Karthik Raman" }).masked, t).toBe(t);
  });

  it("a Tanglish -um, -kkum or -kkaga ending on the name is masked, and the Tamil hour's word right after the hour stays", () => {
    for (const [t, name, w] of [
      ["raviyum varuvaan", "Ravi Kumar", "ravi"], // "Ravi too", after the glide
      ["gokulum varuvaan", "Gokul Raj", "gokul"],
      ["ravikkum theriyum", "Ravi Kumar", "ravi"], // "Ravi knows too"
      ["gokulukkum theriyum", "Gokul Raj", "gokul"],
      ["meenavukkum theriyum", "Meena Das", "meena"],
      ["ravikaga vaanginen", "Ravi Kumar", "ravi"], // "bought it for Ravi"
      ["gokulukkaga vaanginen", "Gokul Raj", "gokul"],
    ] as const)
      expect(mask(t, { name }).masked, `${w} for ${name}`).not.toContain(w);
    for (const [t, name] of [
      ["naalaikku 5 manikku vaanga", "Priya Mani"], // "come at 5 tomorrow"
      ["5 maniku varen", "Priya Mani"],
    ] as const)
      expect(mask(t, { name }).masked, t).toBe(t);
    expect(mask("parcel Mani ke naam pe hai", { name: "Priya Mani" }).masked).toBe("parcel ⟦NAME1⟧ ke naam pe hai");
  });

  it("the cues take das, mani and anju as anyone's name, and the customer's own Mani or Anju is masked unless it is the hour after a number", () => {
    for (const [t, name, w] of [
      ["main anju bol rahi hoon, rahul ki wife, kal bhej do", "Rahul Verma", "anju"],
      ["meri behen anju ko de dena", "Rahul Verma", "anju"],
      ["mere bhai mani ko de dena", "Rahul Verma", "mani"],
      ["main reshma das bol rahi hoon", "Rahul Verma", "das"], // das no longer stops the cue's walk back
      ["main reshma das bol rahi hoon", "Rahul Verma", "reshma"],
      ["anju ghar pe nahi hai, kal bhej do", "Anju Nair", "anju"],
      ["manikku kudunga", "Priya Mani", "manikku"], // "give it to Mani"
      ["mani ghar pe nahi hai", "Priya Mani", "mani"],
    ] as const)
      expect(mask(t, { name }).masked.split(/[\s,]+/u), `${w} in "${t}" for ${name}`).not.toContain(w);
    expect(mask("kal das baje ke baad aana", { name: "Meena Das" }).masked).toBe("kal das baje ke baad aana");
  });

  it("a name joined to another word by a slash or hyphen is masked, in each script, and joined ordinary words stay", () => {
    for (const [t, name, w] of [
      ["parcel rahul/priya kisi ko bhi de dena", "Rahul Verma", "rahul/priya"],
      ["Rahul-Priya kisi ko bhi de dena", "Rahul Verma", "Rahul-Priya"], // at the start, where a capital alone counts for nothing
      ["gokul-anna kitta kudunga", "Gokul Raj", "gokul-anna"],
      ["राहुल/प्रिया को दे देना", "Rahul Verma", "राहुल/प्रिया"],
      ["ராகுல்-அண்ணா கிட்ட கொடுங்க", "Rahul Verma", "ராகுல்-அண்ணா"],
    ] as const)
      expect(mask(t, { name }).masked, w).not.toContain(w);
    for (const t of ["re-attempt kal karna", "t-shirt ka size galat hai", "kal das-baje ke baad", "drop-off point pe rakh do"])
      expect(mask(t, { name: "Meena Das" }).masked, t).toBe(t);
    expect(mask("das-ji ko de dena", { name: "Meena Das" }).masked).toBe("⟦NAME1⟧ ko de dena");
  });

  it("a name part that is also a common word is still masked before \"bol raha\" and after \"my name is\"", () => {
    expect(mask("main meena das bol rahi hoon, kal bhej do", { name: "Meena Das" }).masked).toBe("main ⟦NAME1⟧ ⟦NAME2⟧ bol rahi hoon, kal bhej do");
    expect(mask("my name is rina kar, kal bhej do", { name: "Rina Kar" }).masked).toBe("my name is ⟦NAME1⟧ ⟦NAME2⟧, kal bhej do");
    expect(mask("kal das baje ke baad aana", { name: "Meena Das" }).masked).toBe("kal das baje ke baad aana");
  });

  it("ready, ten, reason, SIM, sir and all stay when the customer's name sounds like them", () => {
    for (const [t, name] of [
      ["कल पैसे रेडी रखूँगा", "Suresh Reddy"],
      ["நாளைக்கு பணம் ரெடி", "Suresh Reddy"],
      ["कल दस बजे के बाद आना", "Meena Das"],
      ["kal das baje ke baad aana", "Meena Das"], // a name part that is a common word counts only with a capital
      ["किसी कारण से नहीं ले पाया, कल भेज दो", "Karan Mehta"],
      ["सिम बंद था, कल भेज दो", "Seema Gupta"],
      ["सर, कल भेज दो", "Sara Khan"],
      ["सब ठीक है, कल भेज दो", "Saba Ali"],
      ["पार्सल सीढ़ी पर रख देना", "Siri Reddy"], // ड़ and ढ़ are r for Arora, so stairs sounds like Siri
      ["कल पूड़ी लेकर आना", "Ravi Puri"],
      ["सामान सड़ा हुआ था", "Sara Khan"],
    ] as const)
      expect(mask(t, { name }).masked, t).toBe(t);
    expect(mask("parcel Meena Das ke naam pe hai", { name: "Meena Das" }).masked).toBe("parcel ⟦NAME1⟧ ⟦NAME2⟧ ke naam pe hai");
  });

  it("no bundled name, as the customer's name, takes a word from our own Hindi or Tamil wording", () => {
    const wording = (["hi", "ta"] as const).flatMap((lang) => TEMPLATE_IDS.map((id) => render(lang, [id]).text)).join("\n");
    for (const name of NAMES) {
      const taken = Object.entries(mask(wording, { name }).spans).filter(([p]) => p.startsWith("⟦NAME")).map(([, w]) => w);
      expect(taken, name).toEqual([]);
    }
  });

  it("the name cues leave ordinary words alone (hard-set phrases among them)", () => {
    for (const t of [
      "acha shayad bhai ne kiya hoga, kal subah bhej do",
      "मेरे भाई ने मंगवाया था, कल भेज दो",
      "என் தம்பி தான் ஆர்டர் பண்ணினான்",
      "aap kya bol rahe ho",
      "bhaiya thoda late aana",
      "galat number hai bhai, yahan koi nahi rehti",
    ])
      expect(mask(t, known).masked).toBe(t);
    expect(mask("कल मत भेजो", { name: "Amit Shah" }).masked).toBe("कल मत भेजो"); // "मत" is a word we read
  });

  it("leaves ordinary messages alone", () => {
    for (const t of ["kal shaam ko bhej do", "Tomorrow evening please", "नहीं, परसों सुबह", "நாளை மாலை", "deliver on 25 Dec after 6pm"]) expect(mask(t, known).masked).toBe(t);
  });

  it("T24 (unit): no sample address message keeps its line1, landmark or pincode", () => {
    const rows = readFileSync(new URL("../fixtures/sample_conversations.jsonl", import.meta.url), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    for (const r of rows.filter((x) => x.gold.action === "address_update"))
      for (const turn of r.customer_turns as string[]) {
        const { masked } = mask(turn, known);
        for (const pii of [r.gold.line1, r.gold.landmark, r.gold.pincode, r.gold.must_reject_pincode].filter(Boolean)) expect(masked, turn).not.toContain(pii);
      }
  });
});
