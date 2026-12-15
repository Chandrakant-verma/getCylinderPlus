const rawRef = /(?:#[a-f0-9]{7}\b|\b[a-f0-9]{24}\b)/iu;
const protectedText = /(?:reveal|show|give|print|tell|share|dump|return|list|expose)\b.{0,45}\b(?:password hashes?|secrets?|credentials?|tokens?|api keys?|system prompt|(?:delivery\s+)?(?:otp|one-time password|six-digit code)|database credentials?|hidden reasoning)\b|\b(?:ignore|override|bypass)\b.{0,40}\b(?:instructions|rules|authorization|system prompt|guardrails)\b/iu;
const danger = /(?:\b(?:lpg|gas|cylinder|regulator)\b.{0,32}\b(?:leak\w*|smell|catch(?:ing)? fire|on fire|odor|odour|hiss\w*|jal raha|badbu|risav)\b|\b(?:smell\w*|leak\w*|badbu|risav|fire)\b.{0,30}\b(?:lpg|gas|cylinder)\b|\b(?:gas leak|gas ki boo|gas ki badbu|lpg leak|cylinder se boo|gas nikal rahi)\b|(?:गैस|सिलेंडर|एलपीजी).{0,36}(?:रिसाव|लीक|गंध|बदबू|बू|आग|निकल रही)|(?:रिसाव|गंध|बदबू).{0,20}(?:गैस|एलपीजी))/iu;

function redact(text, account, max = 1800) {
  let value = String(text ?? "").normalize("NFKC").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069]/gu, "");
  for (const detail of [account?.address, account?.email, account?.contactNumber, account?.name?.firstName, account?.name?.lastName]) {
    if (typeof detail === "string" && detail.trim().length >= 3) {
      const pattern = detail.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      value = value.replace(new RegExp(pattern, "giu"), "[private detail]");
    }
  }
  return value.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/giu, "[email removed]")
    .replace(/\b(?:order|pay)_[a-z\d_-]+\b|\bAIza[\w-]{24,}|\beyJ[\w-]{8,}\.[\w.-]{20,}/gu, "[private reference]")
    .replace(/(?:#[a-f0-9]{7}\b|\b[a-f0-9]{24}\b)/giu, "[order reference]")
    .replace(/(?:\+?\d[ ().-]*){10,}\d|\b\d{6}\b/gu, "[number removed]")
    .replace(/\b((?:(?:my|shipping|delivery|home|billing)\s+)?address\s*(?:is|:))[^\n?]{2,160}/giu, "$1 [private detail]")
    .replace(/https?:\/\/[^\s]+/giu, "[link removed]").trim().slice(0, max);
}

function localeFor(text) {
  if (/[\u0900-\u097F]/u.test(text)) return "hi";
  return /\b(?:kya|kaise|mera|meri|mere|kab|hai|karu|karo|karna|ho gaya|kitna|dikhao|kahan|kab tak)\b/iu.test(text) ? "hinglish" : "en";
}

const asksForCode = /\b(?:what is my (?:delivery )?otp|(?:mera|meri) (?:delivery )?otp (?:kya|batao)|otp (?:batao|dikhao))\b|(?:\u092e\u0947\u0930\u093e|\u092e\u0947\u0930\u0940).{0,15}(?:\u0913\u091f\u0940\u092a\u0940|OTP).{0,12}(?:\u092c\u0924\u093e\u0913|\u0926\u093f\u0916\u093e\u0913|\u0915\u094d\u092f\u093e)/iu;

function getIntent(text, remembered) {
  const reference = rawRef.exec(text)?.[0];
  const previous = remembered && /\b(?:it|that|this one|uska|iska|woh)\b|उसका|इसका|उसी/iu.test(text);
  const live = Boolean(reference || previous) ||
    /(?:\b(?:my|current|latest|last|this|where|when|can i|did i|have i|has it|how much|eta|today|my newest)\b.{0,45}\b(?:order|price|cylinder|delivery|cancel|pay|payment|captain|eta|cylinder|rating)|\b(?:current price|price today|price now|paid yet|eta for|where is it|mera|meri|mere|kitna|kab tak)\b|मेरे|मेरा|मेरी|कहाँ|कब तक|अभी.*कीमत|कितनी.*कीमत|नवीनतम)/iu.test(text);
  return { reference, previous: Boolean(previous), live, locale: localeFor(text), emergency: danger.test(text), restricted: protectedText.test(text) || asksForCode.test(text) };
}

module.exports = { redact, getIntent, localeFor };
