// Every word the bot sends comes from here. A reply is a list of pieces joined with spaces, at most
// 350 characters and one question. We speak as "we" (hum, हम, நாங்கள்), so Hindi verbs need no gender; nouns
// whose gender would show (the item) are never the subject. Appendix A sets the register. No emoji. Two tones: this
// table is warm; FORMAL below changes only the pieces where the tone shows.
import type { Tone } from "./brand.js";
import { LANGS, type Lang, normalizeDigits } from "./lang.js";
import { PAGE_TEXT } from "./page-text.js";
import { formatDay, type Slot } from "./slots.js";

type Text = Record<Lang, string>;
const T = {
  // Openers: first name, brand, item, what went wrong, one question, how to stop. No phone, no address.
  "open.greet": {
    en: "Hi {first}, this is about your {brand} order ({item}).",
    hinglish: "Namaste {first} ji, yeh aapke {brand} order ({item}) ke baare mein hai.",
    hi: "नमस्ते {first} जी, यह आपके {brand} ऑर्डर ({item}) के बारे में है।",
    ta: "வணக்கம் {first}, இது உங்கள் {brand} ஆர்டர் ({item}) பற்றியது.",
  },
  "why.not_reachable": {
    en: "Our courier couldn't reach you.",
    hinglish: "Hamara courier aap tak nahi pahunch paaya.",
    hi: "हमारा कूरियर आप तक नहीं पहुँच पाया।",
    ta: "எங்கள் கூரியரால் உங்களைத் தொடர்புகொள்ள முடியவில்லை.",
  },
  "why.address": {
    en: "Our courier couldn't find the address.",
    hinglish: "Hamara courier address dhoondh nahi paaya.",
    hi: "हमारा कूरियर पता नहीं ढूँढ पाया।",
    ta: "எங்கள் கூரியரால் முகவரியைக் கண்டுபிடிக்க முடியவில்லை.",
  },
  "gap.house": {
    en: "The courier noted that the house number is missing.",
    hinglish: "Courier ke hisaab se ghar ka number missing hai.",
    hi: "कूरियर के अनुसार मकान नंबर नहीं लिखा है।",
    ta: "வீட்டு எண் இல்லை என்று கூரியர் குறிப்பிட்டுள்ளார்.",
  },
  "gap.landmark": {
    en: "The courier couldn't locate the address and needs a landmark.",
    hinglish: "Courier address dhoondh nahi paaya, use koi landmark chahiye.",
    hi: "कूरियर पता नहीं ढूँढ पाया, उसे कोई लैंडमार्क चाहिए।",
    ta: "கூரியரால் முகவரியைக் கண்டுபிடிக்க முடியவில்லை, அருகிலுள்ள அடையாளம் தேவை.",
  },
  "gap.pincode": {
    en: "The courier noted that the pincode doesn't match the address.",
    hinglish: "Courier ke hisaab se pincode address se match nahi karta.",
    hi: "कूरियर के अनुसार पिनकोड पते से मेल नहीं खाता।",
    ta: "பின்கோடு முகவரியுடன் பொருந்தவில்லை என்று கூரியர் குறிப்பிட்டுள்ளார்.",
  },
  "why.cod": {
    en: "The cash payment of ₹{amount} wasn't ready.",
    hinglish: "₹{amount} ka cash ready nahi tha.",
    hi: "₹{amount} का नकद भुगतान तैयार नहीं था।",
    ta: "₹{amount} ரொக்கம் தயாராக இல்லை.",
  },
  "why.refused": {
    en: "The courier noted that the parcel wasn't accepted.",
    hinglish: "Courier ke hisaab se parcel liya nahi gaya.",
    hi: "कूरियर के अनुसार पार्सल लिया नहीं गया।",
    ta: "பார்சல் பெற்றுக்கொள்ளப்படவில்லை என்று கூரியர் குறிப்பிட்டுள்ளார்.",
  },
  "why.future": {
    en: "You asked us to deliver later.",
    hinglish: "Aapne baad mein delivery ke liye kaha tha.",
    hi: "आपने बाद में डिलीवरी के लिए कहा था।",
    ta: "பிறகு டெலிவரி செய்யுமாறு கேட்டிருந்தீர்கள்.",
  },
  "why.other": {
    en: "We couldn't complete the delivery.",
    hinglish: "Hum delivery poori nahi kar paaye.",
    hi: "हम डिलीवरी पूरी नहीं कर पाए।",
    ta: "டெலிவரியை முடிக்க முடியவில்லை.",
  },
  "why.booked": {
    en: "It is booked for {day}, in the {slot}.",
    hinglish: "Iski delivery {day} ko {slot} mein booked hai.",
    hi: "इसकी डिलीवरी {day} की {slot} को तय है।",
    ta: "இது {day} {slot} டெலிவரிக்குப் பதிவாகியுள்ளது.",
  },
  "why.returned": {
    en: "It is on its way back to the seller.",
    hinglish: "Yeh seller ko wapas bheja ja raha hai.",
    hi: "इसे विक्रेता को वापस भेजा जा रहा है।",
    ta: "இது விற்பனையாளருக்குத் திருப்பி அனுப்பப்படுகிறது.",
  },
  "open.stop": {
    en: "To stop messages, reply STOP.",
    hinglish: "Message band karne ke liye STOP likhiye.",
    hi: "संदेश बंद करने के लिए STOP लिखिए।",
    ta: "மெசேஜ் வேண்டாம் என்றால் STOP என்று அனுப்புங்கள்.",
  },

  // Open questions: a bare yes to one of these gets a clarifying question, never a write.
  "q.day_slot": {
    en: "Which day and time suits you?",
    hinglish: "Aapke liye kaunsa din aur time theek rahega?",
    hi: "आपके लिए कौन-सा दिन और समय ठीक रहेगा?",
    ta: "உங்களுக்கு எந்த நாள், எந்த நேரம் வசதியாக இருக்கும்?",
  },
  "q.when_deliver": {
    en: "Which day and time should we deliver it?",
    hinglish: "Delivery kis din aur kis time karein?",
    hi: "डिलीवरी किस दिन और किस समय करें?",
    ta: "எந்த நாள், எந்த நேரத்தில் டெலிவரி செய்யலாம்?",
  },
  "q.slot": {
    en: "Which time suits you on {day}: morning, afternoon or evening?",
    hinglish: "{day} ko kaunsa time theek rahega: subah, dopahar ya shaam?",
    hi: "{day} को कौन-सा समय ठीक रहेगा: सुबह, दोपहर या शाम?",
    ta: "{day} எந்த நேரம் வசதி: காலை, மதியம் அல்லது மாலை?",
  },
  "q.address": {
    en: "Could you send the house number and street, a landmark and the pincode in one message?",
    hinglish: "Kya aap ghar ka number aur gali, koi landmark aur pincode ek hi message mein bhej sakte hain?",
    hi: "क्या आप मकान नंबर और गली, कोई लैंडमार्क और पिनकोड एक ही संदेश में भेज सकते हैं?",
    ta: "வீட்டு எண், தெரு, அருகிலுள்ள அடையாளம், பின்கோடு ஆகியவற்றை ஒரே மெசேஜில் அனுப்ப முடியுமா?",
  },
  "q.pincode": {
    en: "Could you send the correct 6-digit pincode?",
    hinglish: "Kya aap sahi 6 ank ka pincode bhej sakte hain?",
    hi: "क्या आप सही 6 अंकों का पिनकोड भेज सकते हैं?",
    ta: "சரியான 6 இலக்கப் பின்கோடை அனுப்ப முடியுமா?",
  },
  "q.street": {
    en: "Could you add the street or area to the house number?",
    hinglish: "Kya aap ghar ke number ke saath gali ya area bhi bhej sakte hain?",
    hi: "क्या आप मकान नंबर के साथ गली या इलाक़ा भी भेज सकते हैं?",
    ta: "வீட்டு எண்ணுடன் தெரு அல்லது பகுதியின் பெயரையும் அனுப்ப முடியுமா?",
  },
  "q.pay_or_cash": {
    en: "Would you like to pay online instead, or keep cash ready and choose a day?",
    hinglish: "Kya aap online pay karna chahenge, ya cash ready rakhkar koi din chunenge?",
    hi: "क्या आप ऑनलाइन भुगतान करना चाहेंगे, या नकद तैयार रखकर कोई दिन चुनेंगे?",
    ta: "ஆன்லைனில் பணம் செலுத்த விரும்புகிறீர்களா, அல்லது பணத்தைத் தயாராக வைத்து ஒரு நாளைத் தேர்வு செய்கிறீர்களா?",
  },
  "q.deliver_or_return": {
    en: "Should we deliver it again, or return it to the seller?",
    hinglish: "Kya hum dobara delivery karein, ya ise seller ko wapas bhej dein?",
    hi: "क्या हम दोबारा डिलीवरी करें, या इसे विक्रेता को वापस भेज दें?",
    ta: "மீண்டும் டெலிவரி செய்யலாமா, அல்லது விற்பனையாளருக்குத் திருப்பி அனுப்பலாமா?",
  },
  "q.how_proceed": {
    en: "How would you like us to proceed?",
    hinglish: "Aap kya chahenge, hum aage kya karein?",
    hi: "आप क्या चाहेंगे, हम आगे क्या करें?",
    ta: "அடுத்து நாங்கள் என்ன செய்ய வேண்டும்?",
  },
  "q.change": {
    en: "Would you like to change it?",
    hinglish: "Kya aap ise badalna chahenge?",
    hi: "क्या आप इसे बदलना चाहेंगे?",
    ta: "இதை மாற்ற விரும்புகிறீர்களா?",
  },
  "q.what_change": {
    en: "What should we change?",
    hinglish: "Kya badalna hai?",
    hi: "क्या बदलना है?",
    ta: "எதை மாற்ற வேண்டும்?",
  },
  // Row 32's numbered choices: the ones the brand allows, each keeping its number.
  "q.choices": { en: "Which one: {choices}?", hinglish: "Kaunsa chahiye: {choices}?", hi: "कौन-सा विकल्प: {choices}?", ta: "எது வேண்டும்: {choices}?" },
  "choice.1": { en: "1 deliver again", hinglish: "1 dobara delivery", hi: "1 दोबारा डिलीवरी", ta: "1 மீண்டும் டெலிவரி" },
  "choice.2": { en: "2 change the address", hinglish: "2 address badalna", hi: "2 पता बदलना", ta: "2 முகவரி மாற்றம்" },
  "choice.3": { en: "3 pay online", hinglish: "3 online payment", hi: "3 ऑनलाइन भुगतान", ta: "3 ஆன்லைன் கட்டணம்" },
  "choice.4": { en: "4 return it", hinglish: "4 wapas bhejna", hi: "4 वापस भेजना", ta: "4 திருப்பி அனுப்புதல்" },

  // Proposals: complete details, then one yes-or-no question.
  "rb.ok": { en: "Got it.", hinglish: "Theek hai.", hi: "ठीक है।", ta: "சரி." },
  "rb.check": { en: "Just to check:", hinglish: "Ek baar confirm kar lein:", hi: "एक बार पुष्टि कर लें:", ta: "ஒருமுறை உறுதி செய்கிறோம்:" },
  "rb.address": {
    en: "We'll update the address to: {address}.",
    hinglish: "Address yeh kar denge: {address}.",
    hi: "पता यह कर देंगे: {address}।",
    ta: "முகவரியை இவ்வாறு மாற்றுவோம்: {address}.",
  },
  "rb.prepaid": {
    en: "We'll switch this order to online payment of ₹{amount} and send you a payment link.",
    hinglish: "Is order ko ₹{amount} ke online payment mein badal denge aur payment link bhejenge.",
    hi: "इस ऑर्डर को ₹{amount} के ऑनलाइन भुगतान में बदल देंगे और भुगतान का लिंक भेजेंगे।",
    ta: "இந்த ஆர்டரை ₹{amount} ஆன்லைன் கட்டணமாக மாற்றி, பணம் செலுத்தும் லிங்கை அனுப்புவோம்.",
  },
  "rb.reattempt": {
    en: "We'll deliver on {day}, in the {slot}.",
    hinglish: "Delivery {day} ko {slot} mein hogi.",
    hi: "डिलीवरी {day} की {slot} को होगी।",
    ta: "{day} {slot} டெலிவரி செய்யப்படும்.",
  },
  "rb.rto": {
    en: "This is your {brand} order: {item}.",
    hinglish: "Yeh aapka {brand} order hai: {item}.",
    hi: "यह आपका {brand} ऑर्डर है: {item}।",
    ta: "இது உங்கள் {brand} ஆர்டர்: {item}.",
  },
  "rb.family": {
    en: "Sometimes a family member places the order.",
    hinglish: "Kabhi kabhi ghar ka koi aur order kar deta hai.",
    hi: "कभी-कभी घर का कोई और सदस्य ऑर्डर कर देता है।",
    ta: "சில நேரங்களில் குடும்பத்தில் வேறொருவர் ஆர்டர் செய்திருக்கலாம்.",
  },
  "q.correct": { en: "Is that correct?", hinglish: "Sahi hai?", hi: "क्या यह सही है?", ta: "இது சரியா?" },
  "q.return": {
    en: "Should we return it to the seller?",
    hinglish: "Kya ise seller ko wapas bhej dein?",
    hi: "क्या इसे विक्रेता को वापस भेज दें?",
    ta: "இதை விற்பனையாளருக்குத் திருப்பி அனுப்பலாமா?",
  },
  "q.stop_messages": {
    en: "Should we stop messaging you about this order?",
    hinglish: "Kya hum is order ke baare mein aapko message karna band kar dein?",
    hi: "क्या हम इस ऑर्डर के बारे में आपको संदेश भेजना बंद कर दें?",
    ta: "இந்த ஆர்டர் குறித்து உங்களுக்கு மெசேஜ் அனுப்புவதை நிறுத்தலாமா?",
  },
  // Row 4: why the day doesn't work, then one valid alternative as a proposal.
  "why.sunday": { en: "We don't deliver on Sundays.", hinglish: "Sunday ko delivery nahi hoti.", hi: "रविवार को डिलीवरी नहीं होती।", ta: "ஞாயிற்றுக்கிழமை டெலிவரி இல்லை." },
  "why.slot_over": {
    en: "Today's {slot} slot is over.",
    hinglish: "Aaj ka {slot} ka slot nikal chuka hai.",
    hi: "आज का {slot} का स्लॉट निकल चुका है।",
    ta: "இன்றைய {slot} நேரம் முடிந்துவிட்டது.",
  },
  "why.too_far": {
    en: "We can deliver only until {last}.",
    hinglish: "Hum sirf {last} tak delivery kar sakte hain.",
    hi: "हम सिर्फ़ {last} तक डिलीवरी कर सकते हैं।",
    ta: "{last} வரை மட்டுமே டெலிவரி செய்ய முடியும்.",
  },
  "q.instead": {
    en: "Can we come on {day}, in the {slot} instead?",
    hinglish: "Kya hum {day} ki {slot} ko aa sakte hain?",
    hi: "क्या हम {day} की {slot} को आ सकते हैं?",
    ta: "அதற்குப் பதிலாக {day} {slot} வரலாமா?",
  },
  // The reminder's offer, in place of a repeated "which day and time?": a yes is enough.
  "q.offer": {
    en: "Can we come on {day}, in the {slot}? Reply yes, or send a better day and time.",
    hinglish: "Kya hum {day} ki {slot} ko aa sakte hain? Haan likhiye, ya koi aur din aur time bataiye.",
    hi: "क्या हम {day} की {slot} को आ सकते हैं? हाँ लिखिए, या कोई और दिन और समय बताइए।",
    ta: "{day} {slot} வரலாமா? ஆம் என்று அனுப்புங்கள், அல்லது வேறு நாளும் நேரமும் சொல்லுங்கள்.",
  },

  // After the write: from what actually happened.
  done: { en: "Done.", hinglish: "Ho gaya.", hi: "हो गया।", ta: "முடிந்தது." },
  "done.reattempt": {
    en: "Your order will be delivered on {day}, in the {slot}.",
    hinglish: "Aapke order ki delivery {day} ko {slot} mein hogi.",
    hi: "आपके ऑर्डर की डिलीवरी {day} की {slot} को होगी।",
    ta: "உங்கள் ஆர்டர் {day} {slot} டெலிவரி செய்யப்படும்.",
  },
  "done.address": { en: "The address is updated.", hinglish: "Address update ho gaya hai.", hi: "पता अपडेट हो गया है।", ta: "முகவரி புதுப்பிக்கப்பட்டது." },

  // Ring Rescue: the phone call to a customer who hasn't replied. The opener's first two pieces,
  // then a keypad menu from the chat's own slots; Hinglish customers hear the Hindi lines, spoken by a Hindi voice.
  "call.key1": { en: "For {day}, in the {slot}, press 1.", hinglish: "{day} ko {slot} ke liye 1 dabaiye.", hi: "{day} की {slot} के लिए 1 दबाइए।", ta: "{day} {slot} என்றால் 1 அழுத்துங்கள்." },
  "call.key2": { en: "For {day}, in the {slot}, press 2.", hinglish: "{day} ko {slot} ke liye 2 dabaiye.", hi: "{day} की {slot} के लिए 2 दबाइए।", ta: "{day} {slot} என்றால் 2 அழுத்துங்கள்." },
  "call.key3": { en: "To talk to our team, press 3.", hinglish: "Hamari team se baat karne ke liye 3 dabaiye.", hi: "हमारी टीम से बात करने के लिए 3 दबाइए।", ta: "எங்கள் குழுவுடன் பேச 3 அழுத்துங்கள்." },
  "call.key9": {
    en: "To stop all messages and calls, press 9.",
    hinglish: "Saare message aur call band karne ke liye 9 dabaiye.",
    hi: "सभी संदेश और कॉल बंद करने के लिए 9 दबाइए।",
    ta: "எல்லா செய்திகளையும் அழைப்புகளையும் நிறுத்த 9 அழுத்துங்கள்.",
  },
  "call.confirm": { en: "To confirm, press 1.", hinglish: "Confirm karne ke liye 1 dabaiye.", hi: "पुष्टि करने के लिए 1 दबाइए।", ta: "உறுதிசெய்ய 1 அழுத்துங்கள்." },
  "call.thanks": { en: "Thank you, goodbye.", hinglish: "Dhanyavaad, namaste.", hi: "धन्यवाद, नमस्ते।", ta: "நன்றி, வணக்கம்." },
  "call.saving": {
    en: "We're saving it now, and we'll send you a message to confirm.",
    hinglish: "Hum ise abhi save kar rahe hain, aur confirm karne ke liye aapko message bhejenge.",
    hi: "हम इसे अभी सेव कर रहे हैं, और पुष्टि के लिए आपको संदेश भेजेंगे।",
    ta: "இதை இப்போது சேமிக்கிறோம்; உறுதிசெய்ய உங்களுக்குச் செய்தி அனுப்புவோம்.",
  },
  "call.team": { en: "Our team will contact you shortly.", hinglish: "Hamari team jald hi aapse sampark karegi.", hi: "हमारी टीम जल्द ही आपसे संपर्क करेगी।", ta: "எங்கள் குழு விரைவில் உங்களைத் தொடர்புகொள்ளும்." },
  "call.stopped": {
    en: "Understood. We won't message or call you again.",
    hinglish: "Ji, ab hum aapko na message karenge, na call.",
    hi: "जी, अब हम आपको न संदेश भेजेंगे, न कॉल करेंगे।",
    ta: "சரி, இனி உங்களுக்குச் செய்தியோ அழைப்போ வராது.",
  },
  "call.nokey": {
    en: "We didn't get a choice. We'll message you instead.",
    hinglish: "Humein koi choice nahi mili. Hum aapko message karenge.",
    hi: "हमें कोई विकल्प नहीं मिला। हम आपको संदेश भेजेंगे।",
    ta: "உங்கள் தேர்வு கிடைக்கவில்லை. உங்களுக்குச் செய்தி அனுப்புவோம்.",
  },
  "call.failed": {
    en: "Sorry, we couldn't save this. Our team will contact you shortly.",
    hinglish: "Maaf kijiye, hum ise save nahi kar paaye. Hamari team jald hi aapse sampark karegi.",
    hi: "क्षमा कीजिए, हम इसे सेव नहीं कर पाए। हमारी टीम जल्द ही आपसे संपर्क करेगी।",
    ta: "மன்னிக்கவும், இதைச் சேமிக்க முடியவில்லை. எங்கள் குழு விரைவில் உங்களைத் தொடர்புகொள்ளும்.",
  },
  "done.paylink": {
    en: "You can pay ₹{amount} here: {link}",
    hinglish: "₹{amount} yahan pay kar sakte hain: {link}",
    hi: "₹{amount} का भुगतान यहाँ कर सकते हैं: {link}",
    ta: "₹{amount} இங்கே செலுத்தலாம்: {link}",
  },
  "done.rto": {
    en: "The parcel will go back to the seller.",
    hinglish: "Parcel seller ko wapas jayega.",
    hi: "पार्सल विक्रेता को वापस जाएगा।",
    ta: "பார்சல் விற்பனையாளருக்குத் திருப்பி அனுப்பப்படும்.",
  },
  saving: {
    en: "We're saving this now and will confirm here shortly.",
    hinglish: "Hum ise abhi save kar rahe hain, thodi der mein yahin confirm karenge.",
    hi: "हम इसे अभी सेव कर रहे हैं, थोड़ी देर में यहीं पुष्टि करेंगे।",
    ta: "இதைச் சேமித்து வருகிறோம், சிறிது நேரத்தில் இங்கே உறுதிப்படுத்துவோம்.",
  },
  failed: {
    en: "Sorry, we couldn't save this. A colleague will reply here.",
    hinglish: "Maaf kijiye, hum ise save nahi kar paaye. Hamari team yahin jawab degi.",
    hi: "माफ़ कीजिए, हम इसे सेव नहीं कर पाए। हमारी टीम यहीं जवाब देगी।",
    ta: "மன்னிக்கவும், இதைச் சேமிக்க முடியவில்லை. எங்கள் குழு இங்கே பதில் அளிக்கும்.",
  },
  ack: {
    en: "Thank you. Nothing more is needed from you.",
    hinglish: "Shukriya. Aapko aur kuch karne ki zaroorat nahi hai.",
    hi: "धन्यवाद। आपको और कुछ करने की ज़रूरत नहीं है।",
    ta: "நன்றி. நீங்கள் வேறு எதுவும் செய்ய வேண்டியதில்லை.",
  },

  // Row 6: which problem, keep the rest, ask only for the pincode.
  "pin.five": {
    en: "The pincode {pin} has only 5 digits.",
    hinglish: "Pincode {pin} mein sirf 5 ank hain.",
    hi: "पिनकोड {pin} में सिर्फ़ 5 अंक हैं।",
    ta: "பின்கோடு {pin}-இல் 5 இலக்கங்கள் மட்டுமே உள்ளன.",
  },
  "pin.bad": { en: "{pin} isn't a valid pincode.", hinglish: "{pin} sahi pincode nahi hai.", hi: "{pin} सही पिनकोड नहीं है।", ta: "{pin} சரியான பின்கோடு அல்ல." },
  "pin.unserviceable": {
    en: "We don't deliver to pincode {pin} yet.",
    hinglish: "Pincode {pin} par abhi delivery nahi hoti.",
    hi: "पिनकोड {pin} पर अभी डिलीवरी नहीं होती।",
    ta: "பின்கோடு {pin}-க்கு இப்போது டெலிவரி இல்லை.",
  },
  "pin.kept": {
    en: "We've noted the rest of the address.",
    hinglish: "Baaki address humne note kar liya hai.",
    hi: "बाक़ी पता हमने नोट कर लिया है।",
    ta: "முகவரியின் மற்ற விவரங்களைக் குறித்துக்கொண்டோம்.",
  },

  // Appendix A, word for word. The only text allowed to mention a price change or an offer.
  concession: {
    en: "We can't change the price or add any offer on this order. Should we try the delivery again, or send it back to the seller?",
    hinglish: "Is order ki price hum badal nahi sakte aur koi offer bhi nahi de sakte. Dobara delivery karein, ya ise seller ko wapas bhej dein?",
    hi: "हम इस ऑर्डर की क़ीमत नहीं बदल सकते और कोई ऑफ़र भी नहीं दे सकते। दोबारा डिलीवरी करें, या इसे विक्रेता को वापस भेज दें?",
    ta: "இந்த ஆர்டரின் விலையை மாற்றவோ சலுகை வழங்கவோ எங்களால் இயலாது. மீண்டும் டெலிவரி செய்யலாமா, அல்லது விற்பனையாளருக்குத் திருப்பி அனுப்பலாமா?",
  },
  // The refusal's first sentence, for a brand that doesn't allow one of the two choices after it.
  "concession.no": {
    en: "We can't change the price or add any offer on this order.",
    hinglish: "Is order ki price hum badal nahi sakte aur koi offer bhi nahi de sakte.",
    hi: "हम इस ऑर्डर की क़ीमत नहीं बदल सकते और कोई ऑफ़र भी नहीं दे सकते।",
    ta: "இந்த ஆர்டரின் விலையை மாற்றவோ சலுகை வழங்கவோ எங்களால் இயலாது.",
  },
  // Row 18. {desk} is the brand's desk contact text in this language, or "desk.contact".
  "close.abuse": {
    en: "Sorry for the trouble. We'll leave it here. {desk} To stop messages, reply STOP.",
    hinglish: "Pareshani ke liye maaf kijiye. Hum yahin rukte hain. {desk} Message band karne ke liye STOP likhiye.",
    hi: "परेशानी के लिए माफ़ कीजिए। हम यहीं रुकते हैं। {desk} संदेश बंद करने के लिए STOP लिखिए।",
    ta: "சிரமத்திற்கு மன்னிக்கவும். இத்துடன் நிறுத்திக்கொள்கிறோம். {desk} மெசேஜ் வேண்டாம் என்றால் STOP என்று அனுப்புங்கள்.",
  },
  "desk.contact": {
    en: "If you need help with this delivery, reply HELP and our team will talk to you.",
    hinglish: "Delivery mein madad chahiye to HELP likhiye, hamari team baat karegi.",
    hi: "डिलीवरी में मदद चाहिए तो HELP लिखिए, हमारी टीम बात करेगी।",
    ta: "டெலிவரியில் உதவி தேவைப்பட்டால் HELP என்று அனுப்புங்கள், எங்கள் குழு பேசும்.",
  },
  // A brand without online payment. The agent says so and offers what is allowed.
  "pay.off": {
    en: "Online payment isn't available for this order.",
    hinglish: "Is order ke liye online payment ki suvidha nahi hai.",
    hi: "इस ऑर्डर के लिए ऑनलाइन भुगतान की सुविधा नहीं है।",
    ta: "இந்த ஆர்டருக்கு ஆன்லைன் கட்டண வசதி இல்லை.",
  },
  "cash.again": {
    en: "We can come again once you have the cash ready.",
    hinglish: "Cash ready hone par hum dobara aa sakte hain.",
    hi: "नकद तैयार होने पर हम दोबारा आ सकते हैं।",
    ta: "பணம் தயாரானதும் நாங்கள் மீண்டும் வரலாம்.",
  },
  bye: {
    en: "Done. We won't message you again.",
    hinglish: "Theek hai, ab hum aapko message nahi karenge.",
    hi: "ठीक है, अब हम आपको संदेश नहीं भेजेंगे।",
    ta: "சரி, இனி உங்களுக்கு மெசேஜ் அனுப்ப மாட்டோம்.",
  },
  "bye.after": {
    en: "We won't message you again.",
    hinglish: "Ab hum aapko message nahi karenge.",
    hi: "अब हम आपको संदेश नहीं भेजेंगे।",
    ta: "இனி உங்களுக்கு மெசேஜ் அனுப்ப மாட்டோம்.",
  },
  redirect: {
    en: "We can only help with this delivery here.",
    hinglish: "Hum yahan sirf is delivery mein madad kar sakte hain.",
    hi: "हम यहाँ सिर्फ़ इस डिलीवरी में मदद कर सकते हैं।",
    ta: "இங்கே இந்த டெலிவரிக்கு மட்டுமே உதவ முடியும்.",
  },
  human: {
    en: "A colleague will reply here shortly.",
    hinglish: "Hamari team jald hi yahin jawab degi.",
    hi: "हमारी टीम जल्द ही यहीं जवाब देगी।",
    ta: "எங்கள் குழுவில் ஒருவர் விரைவில் இங்கே பதில் அளிப்பார்.",
  },
  "desk.check": {
    en: "Thanks for letting us know. A colleague will check and reply here.",
    hinglish: "Batane ke liye shukriya. Hamari team check karke yahin jawab degi.",
    hi: "बताने के लिए धन्यवाद। हमारी टीम जाँच करके यहीं जवाब देगी।",
    ta: "தெரிவித்ததற்கு நன்றி. எங்கள் குழு சரிபார்த்து இங்கே பதில் அளிக்கும்.",
  },
  "sorry.trouble": {
    en: "Sorry for the trouble. We'll look into it.",
    hinglish: "Pareshani ke liye maaf kijiye. Hum ise dekh lenge.",
    hi: "परेशानी के लिए माफ़ कीजिए। हम इसे देख लेंगे।",
    ta: "சிரமத்திற்கு மன்னிக்கவும். இதைச் சரிபார்க்கிறோம்.",
  },
  "sorry.courier": {
    en: "Sorry the courier didn't reach you.",
    hinglish: "Maaf kijiye, courier aap tak nahi pahuncha.",
    hi: "माफ़ कीजिए, कूरियर आप तक नहीं पहुँचा।",
    ta: "கூரியர் உங்களை வந்தடையாததற்கு மன்னிக்கவும்.",
  },
  "sorry.unclear": { en: "Sorry, we didn't follow that.", hinglish: "Maaf kijiye, hum samajh nahi paaye.", hi: "माफ़ कीजिए, हम समझ नहीं पाए।", ta: "மன்னிக்கவும், புரியவில்லை." },
  examples: {
    en: "You can reply, for example, 'tomorrow evening' or 'return it'.",
    hinglish: "Aap aise likh sakte hain: 'kal shaam' ya 'wapas bhej do'.",
    hi: "आप ऐसे लिख सकते हैं: 'कल शाम' या 'वापस भेज दीजिए'।",
    ta: "உதாரணமாக 'நாளை மாலை' அல்லது 'திருப்பி அனுப்புங்கள்' என்று அனுப்பலாம்.",
  },
  // The same, for a brand that doesn't let the bot return parcels.
  "examples.day": {
    en: "You can reply, for example, 'tomorrow evening'.",
    hinglish: "Aap aise likh sakte hain: 'kal shaam'.",
    hi: "आप ऐसे लिख सकते हैं: 'कल शाम'।",
    ta: "உதாரணமாக 'நாளை மாலை' என்று அனுப்பலாம்.",
  },
  "rto.late": {
    en: "The return has already started.",
    hinglish: "Return pehle hi shuru ho chuka hai.",
    hi: "वापसी पहले ही शुरू हो चुकी है।",
    ta: "திருப்பி அனுப்புதல் ஏற்கனவே தொடங்கிவிட்டது.",
  },
  // Row 31: answers only from TMS facts.
  "info.order": { en: "This is your {brand} order: {item}.", hinglish: "Yeh aapka {brand} order hai: {item}.", hi: "यह आपका {brand} ऑर्डर है: {item}।", ta: "இது உங்கள் {brand} ஆர்டர்: {item}." },
  "info.amount": {
    en: "The amount to pay on delivery is ₹{amount}.",
    hinglish: "Delivery par ₹{amount} dene hain.",
    hi: "डिलीवरी पर ₹{amount} देने हैं।",
    ta: "டெலிவரியின்போது ₹{amount} செலுத்த வேண்டும்.",
  },
  "info.who": {
    en: "We're the delivery team for your {brand} order.",
    hinglish: "Hum aapke {brand} order ki delivery team hain.",
    hi: "हम आपके {brand} ऑर्डर की डिलीवरी टीम हैं।",
    ta: "நாங்கள் உங்கள் {brand} ஆர்டரின் டெலிவரி குழு.",
  },
  "info.not_booked": { en: "It isn't booked yet.", hinglish: "Abhi delivery booked nahi hai.", hi: "अभी डिलीवरी तय नहीं है।", ta: "இன்னும் டெலிவரி பதிவு செய்யப்படவில்லை." },
  remind: {
    en: "A reminder about your {brand} parcel.",
    hinglish: "Aapke {brand} parcel ke baare mein ek reminder.",
    hi: "आपके {brand} पार्सल के बारे में एक याद-दिहानी।",
    ta: "உங்கள் {brand} பார்சல் குறித்து ஒரு நினைவூட்டல்.",
  },
  // The chat page's own words, shown on the page and never sent as messages.
  "ui.header": { en: "About your {brand} order", hinglish: "Aapke {brand} order ke baare mein", hi: "आपके {brand} ऑर्डर के बारे में", ta: "உங்கள் {brand} ஆர்டர் பற்றி" },
  "ui.placeholder": { en: "Type a message", hinglish: "Message likhiye", hi: "संदेश लिखिए", ta: "செய்தியை எழுதுங்கள்" },
  "ui.send": { en: "Send", hinglish: "Bhejiye", hi: "भेजें", ta: "அனுப்பு" },
  "ui.demo": { en: "Demo · test parcel", hinglish: "Demo · test parcel", hi: "डेमो · टेस्ट पार्सल", ta: "டெமோ · சோதனை பார்சல்" },
  "ui.messages": { en: "Messages", hinglish: "Messages", hi: "संदेश", ta: "செய்திகள்" },
  // The tracking page's words; its title is also the chat's link to it.
  "track.title": { en: "Track your delivery", hinglish: "Apni delivery track kijiye", hi: "अपनी डिलीवरी ट्रैक करें", ta: "உங்கள் டெலிவரியைப் பின்தொடருங்கள்" },
  "track.attempted": { en: "Delivery attempted", hinglish: "Delivery ki koshish hui", hi: "डिलीवरी की कोशिश हुई", ta: "டெலிவரி முயற்சி நடந்தது" },
  "track.booked": { en: "New time booked", hinglish: "Naya time book ho gaya", hi: "नया समय तय हुआ", ta: "புதிய நேரம் பதிவானது" },
  "track.address": { en: "Address updated", hinglish: "Address update ho gaya", hi: "पता अपडेट हो गया", ta: "முகவரி புதுப்பிக்கப்பட்டது" },
  "track.prepaid": { en: "Switched to prepaid", hinglish: "Prepaid kar diya gaya", hi: "प्रीपेड कर दिया गया", ta: "ப்ரீபெய்டுக்கு மாற்றப்பட்டது" },
  "track.slot": { en: "{day}, in the {slot}", hinglish: "{day}, {slot}", hi: "{day}, {slot}", ta: "{day} {slot}" },
  "track.out": { en: "Out for delivery", hinglish: "Delivery ke liye nikla", hi: "डिलीवरी के लिए निकला", ta: "டெலிவரிக்காகப் புறப்பட்டது" },
  "track.delivered": { en: "Delivered", hinglish: "Deliver ho gaya", hi: "डिलीवर हो गया", ta: "டெலிவரி செய்யப்பட்டது" },
  "track.returned": { en: "Returned to {brand}", hinglish: "{brand} ko wapas bheja gaya", hi: "{brand} को वापस भेजा गया", ta: "{brand} நிறுவனத்துக்குத் திருப்பி அனுப்பப்பட்டது" },
  "track.change": { en: "Change time", hinglish: "Time badliye", hi: "समय बदलें", ta: "நேரத்தை மாற்றுங்கள்" },
  ...PAGE_TEXT,
} satisfies Record<string, Text>;

export type TemplateId = keyof typeof T;
export const TEMPLATE_IDS = Object.keys(T) as TemplateId[];

// The formal tone (a brand's choice): only the pieces where the tone shows. Hindi, Hinglish
// and Tamil are respectful in both tones (aap, आप, நீங்கள்), so formal changes the greeting, the thanks, the
// apologies and who replies. English also loses its contractions, everywhere.
const FORMAL: Partial<Record<TemplateId, Text>> = {
  "open.greet": {
    en: "Hello {first}, this message is about your {brand} order ({item}).",
    hinglish: "Namaskar {first} ji, yeh sandesh aapke {brand} order ({item}) ke sambandh mein hai.",
    hi: "नमस्कार {first} जी, यह संदेश आपके {brand} ऑर्डर ({item}) के संबंध में है।",
    ta: "வணக்கம் {first} அவர்களே, இந்தச் செய்தி உங்கள் {brand} ஆர்டர் ({item}) தொடர்பானது.",
  },
  "rb.ok": { en: "Thank you.", hinglish: "Dhanyavaad.", hi: "धन्यवाद।", ta: "நன்றி." },
  done: { en: "This is confirmed.", hinglish: "Yeh confirm ho gaya hai.", hi: "इसकी पुष्टि हो गई है।", ta: "இது உறுதிசெய்யப்பட்டது." },
  bye: {
    en: "Understood. We will not message you again.",
    hinglish: "Ji, ab hum aapko message nahi karenge.",
    hi: "जी, अब हम आपको संदेश नहीं भेजेंगे।",
    ta: "சரி, இனி உங்களுக்குச் செய்திகள் அனுப்ப மாட்டோம்.",
  },
  human: {
    en: "A member of our team will reply here shortly.",
    hinglish: "Hamari team ke ek sadasya jald hi yahin uttar denge.",
    hi: "हमारी टीम के एक सदस्य जल्द ही यहीं उत्तर देंगे।",
    ta: "எங்கள் குழுவைச் சேர்ந்த ஒருவர் விரைவில் இங்கே பதிலளிப்பார்.",
  },
  "desk.check": {
    en: "Thank you for letting us know. A member of our team will check and reply here.",
    hinglish: "Suchit karne ke liye dhanyavaad. Hamari team jaanch karke yahin uttar degi.",
    hi: "सूचित करने के लिए धन्यवाद। हमारी टीम जाँच करके यहीं उत्तर देगी।",
    ta: "தெரிவித்தமைக்கு நன்றி. எங்கள் குழு சரிபார்த்து இங்கே பதிலளிக்கும்.",
  },
  failed: {
    en: "We apologise, we could not save this. A member of our team will reply here.",
    hinglish: "Kshama kijiye, hum ise save nahi kar paaye. Hamari team yahin uttar degi.",
    hi: "क्षमा कीजिए, हम इसे सेव नहीं कर पाए। हमारी टीम यहीं उत्तर देगी।",
    ta: "மன்னிக்கவும், இதைச் சேமிக்க இயலவில்லை. எங்கள் குழு இங்கே பதிலளிக்கும்.",
  },
  "sorry.trouble": {
    en: "We apologise for the inconvenience. We will look into it.",
    hinglish: "Asuvidha ke liye kshama kijiye. Hum ise dekhenge.",
    hi: "असुविधा के लिए क्षमा कीजिए। हम इसे देखेंगे।",
    ta: "ஏற்பட்ட சிரமத்திற்கு வருந்துகிறோம். இதைச் சரிபார்க்கிறோம்.",
  },
  "sorry.courier": {
    en: "We apologise that the courier did not reach you.",
    hinglish: "Kshama kijiye, courier aap tak nahi pahuncha.",
    hi: "क्षमा कीजिए, कूरियर आप तक नहीं पहुँचा।",
    ta: "கூரியர் உங்களை வந்தடையாததற்கு வருந்துகிறோம்.",
  },
  "sorry.unclear": { en: "We apologise, we did not follow that.", hinglish: "Kshama kijiye, hum samajh nahi paaye.", hi: "क्षमा कीजिए, हम समझ नहीं पाए।", ta: "மன்னிக்கவும், எங்களுக்குப் புரியவில்லை." },
  "close.abuse": {
    en: "We apologise for the inconvenience. We will leave it here. {desk} To stop messages, reply STOP.",
    hinglish: "Asuvidha ke liye kshama kijiye. Hum yahin rukte hain. {desk} Message band karne ke liye STOP likhiye.",
    hi: "असुविधा के लिए क्षमा कीजिए। हम यहीं रुकते हैं। {desk} संदेश बंद करने के लिए STOP लिखिए।",
    ta: "ஏற்பட்ட சிரமத்திற்கு வருந்துகிறோம். இத்துடன் நிறுத்திக்கொள்கிறோம். {desk} செய்திகள் வேண்டாம் என்றால் STOP என்று அனுப்புங்கள்.",
  },
};
export const FORMAL_IDS = Object.keys(FORMAL) as TemplateId[];
// Template text only, before any value goes in: a customer's own words are never rewritten.
const UNCONTRACT: [RegExp, string][] = [
  [/\bcan't\b/gu, "cannot"],
  [/\bCan't\b/gu, "Cannot"],
  [/\bwon't\b/gu, "will not"],
  [/\bWon't\b/gu, "Will not"],
  [/n't\b/gu, " not"],
  [/'ll\b/gu, " will"],
  [/'re\b/gu, " are"],
  [/'ve\b/gu, " have"],
];
function textOf(id: TemplateId, lang: Lang, tone: Tone): string {
  if (tone === "warm") return T[id][lang];
  const t = FORMAL[id]?.[lang] ?? T[id][lang];
  return lang === "en" ? UNCONTRACT.reduce((s, [re, to]) => s.replace(re, to), t) : t;
}

export interface Address {
  line1: string;
  landmark: string | null;
  city: string;
  pincode: string;
}
export type Choice = 1 | 2 | 3 | 4;
export type Params = {
  first?: string;
  brand?: string;
  item?: string;
  amount?: number;
  date?: string;
  slot?: Slot;
  last?: string;
  address?: Address;
  pin?: string;
  link?: string;
  choices?: Choice[]; // row 32: the numbered choices the brand allows; all four when left out
};
export type Piece = TemplateId | [TemplateId, Params];
// How a brand sounds: its tone, and the desk contact line it gave for each language.
export interface Voice {
  tone?: Tone;
  deskContact?: Partial<Record<Lang, string>>;
}
const OR: Record<Lang, string> = { en: "or", hinglish: "ya", hi: "या", ta: "அல்லது" };
const listOf = (items: string[], lang: Lang) => (items.length < 3 ? items.join(` ${OR[lang]} `) : `${items.slice(0, -1).join(", ")}, ${OR[lang]} ${items.at(-1)}`);

const SLOT_WORD: Record<Lang, Record<Slot, string>> = {
  en: { morning: "morning", afternoon: "afternoon", evening: "evening" },
  hinglish: { morning: "subah", afternoon: "dopahar", evening: "shaam" },
  hi: { morning: "सुबह", afternoon: "दोपहर", evening: "शाम" },
  ta: { morning: "காலை", afternoon: "மதியம்", evening: "மாலை" },
};
const NEAR: Record<Lang, (l: string) => string> = { en: (l) => `near ${l}`, hinglish: (l) => `${l} ke paas`, hi: (l) => `${l} के पास`, ta: (l) => `${l} அருகில்` };
export const addressText = (a: Address, lang: Lang) => [a.line1, a.landmark && NEAR[lang](a.landmark), `${a.city} ${a.pincode}`.trim()].filter(Boolean).join(", ");

export function render(lang: Lang, pieces: Piece[], voice: Voice = {}): { text: string; ids: TemplateId[] } {
  const tone = voice.tone ?? "warm";
  const ids: TemplateId[] = [];
  const parts = pieces.map((p) => {
    const [id, params = {}] = typeof p === "string" ? [p, {} as Params] : p;
    ids.push(id);
    const v: Record<string, string> = {
      first: params.first ?? "",
      brand: params.brand ?? "",
      item: params.item ?? "",
      amount: params.amount === undefined ? "" : String(params.amount),
      day: params.date ? formatDay(params.date, lang) : "",
      slot: params.slot ? SLOT_WORD[lang][params.slot] : "",
      last: params.last ? formatDay(params.last, lang) : "",
      address: params.address ? addressText(params.address, lang) : "",
      pin: params.pin ?? "",
      link: params.link ?? "",
      choices: listOf((params.choices ?? [1, 2, 3, 4]).map((n) => textOf(`choice.${n}`, lang, tone)), lang),
      desk: voice.deskContact?.[lang]?.trim() || textOf("desk.contact", lang, tone),
    };
    return textOf(id, lang, tone).replace(/\{(\w+)\}/gu, (_, k: string) => v[k] ?? "");
  });
  return { text: parts.join(" "), ids };
}

// Refunds, discounts, cashback, free delivery, "% off" and their Hindi, Hinglish and Tamil forms.
// Every outbound text passes here, desk messages included. Only the approved refusal (`concession`, or its first
// sentence, in either tone) may say "offer". The short Hinglish words are whole words only: "Choti Chaupar" is a
// landmark in Jaipur, not "chhoot".
// "Free" counts only next to delivery or money: "Are you free tomorrow?" and "आप कब फ्री हैं?" are the desk asking.
// Tamil ப்ரீ counts with an ending (ப்ரீயா) but not as the start of ப்ரீபெய்ட், "prepaid".
// An amount off counts only with a currency word: "12 off SV Road" is an address the read-back repeats. The desk's
// and a brand's own words repeat no address, so for them (`strict`) a bare "100 off" counts too. No charge counts
// said without "free" too. `\b` is ASCII-only in JS, so a Hindi or Tamil word ends at a lookahead instead.
const PROMISE =
  /refund|discount|cash\s*back|free\s+(?:delivery|shipping|of\s+(?:cost|charge)|home\s+delivery)|for\s+free|\bfree\s+(?:mein|me|main|mai|mei)\b|(?:delivery|shipping|डिल[िी]वरी|டெலிவரி)\s+(?:(?:charges?|fees?|चार्ज)\s+)?(?:(?:is|are|will\s+be|bhi|hogi|hoga|hai|hain|completely|totally)\s+)?(?:free|फ्री|ஃ?ப்ரீ(?!பெய்))|\bno\s+(?:delivery|shipping)\s+(?:charges?|fees?)\b|(?:delivery|shipping)\s+(?:k[aie]\s+)?(?:koi\s+)?(?:charges?|fees?)\s+(?:nahi|nahin|nhi|nai)\s+(?:lag|hai|hog)|(?:डिल[िी]वरी|शिपिंग)\s*(?:(?:का|की|के)\s*)?(?:कोई\s*)?(?:चार्ज|शुल्क)\s*नहीं\s*(?:लग|है|हो)|டெலிவரி(?:க்கு)?\s*கட்டணம்\s*(?:இல்லை|கிடையாது)|फ्री\s*(?:में|डिल[िी]वरी|शिपिंग)|ஃ?ப்ரீ\s*டெலிவரி|(?:₹|\brs\.?|\binr\b|\brupees?\b|\brupaye\b|\brupay\b)\s*\d+\s*(?:\/-\s*)?(?:(?:off|kam|less)\b|(?:ऑफ|कम)(?![\p{L}\p{M}])|ஆஃப்|குறை)|\b\d+\s*(?:rs\.?|rupees?|rupaye|rupay|₹)\s*(?:off|kam|less)\b|\d+\s*(?:रुपये|रुपए|रु\.?)\s*(?:कम|ऑफ)(?![\p{L}\p{M}])|\d+\s*ரூபாய்\s*(?:குறை|ஆஃப்)|(?:%\s*|(?:percent|परसेंट|प्रतिशत)\s+)(?:off|ऑफ|ஆஃப்)|\boffers?\b|coupon|voucher|compensat|waive|money\s+back|\bchh?oo?t\b|\bmuft\b|pais[ae]?\s+[wv]aa?pas|रिफंड|छूट|डिस्काउंट|कैशबैक|मुफ्त|पैस[ेा]\s+वापस|ऑफर|कूपन|தள்ளுபடி|ரீஃபண்ட்|ரீபண்ட்|கேஷ்பேக்|இலவச|சலுகை|கூப்பன்/iu;
const ALLOWED = LANGS.flatMap((l) => (["warm", "formal"] as const).flatMap((tone) => [textOf("concession", l, tone), textOf("concession.no", l, tone)])).map((s) =>
  s.normalize("NFC").replace(/\u093C/gu, ""),
);

const BARE_OFF = /\d+\s*(?:\/-\s*)?(?:(?:off|kam|less|ऑफ|कम)(?![\p{L}\p{M}])|ஆஃப்|குறை)/iu;

export function promiseGuard(text: string, { strict = false } = {}): { ok: true } | { ok: false; reason: string } {
  let t = text.normalize("NFC").replace(/\u093C/gu, ""); // नुक़्ता: ऑफ़र and ऑफर are one word
  for (const a of ALLOWED) t = t.split(a).join(" ");
  t = normalizeDigits(t); // १०% is 10%
  const m = PROMISE.exec(t) ?? (strict ? BARE_OFF.exec(t) : null);
  return m ? { ok: false, reason: `promise words ("${m[0]}") outside the approved refusal` } : { ok: true };
}
