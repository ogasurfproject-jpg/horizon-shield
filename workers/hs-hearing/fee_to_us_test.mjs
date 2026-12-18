/* FEE_TO_US_RE (2026-12-13): while a price question is pending, a shop's price answer is stored,
   and a question about our fee still goes to a person. Strings are escaped so this file has no prose. */
import { FEE_TO_US_RE, FEE_INQUIRY_RE, MONEY_WORDS_RE, askedAboutPrices } from "./src/concierge.js";
let fails = 0;
const ok = (n, c) => { console.log((c ? "  ok   " : "  NG   ") + n); if (!c) fails++; };
const ANSWER_COST = "\u8cbb\u7528\u306f1\u679a\u3042\u305f\u308a\u3067\u3059";        // the cost is per sheet
const ANSWER_HOWMUCH = "\u3044\u304f\u3089\u304b\u304b\u308a\u307e\u3059\u304b\u3068\u3088\u304f\u805e\u304b\u308c\u307e\u3059"; // we are often asked how much it costs
const ASK_LISTING = "\u63b2\u8f09\u6599\u306f\u3042\u308a\u307e\u3059\u304b";             // is there a listing fee
const ASK_PAYMENT = "\u304a\u652f\u6255\u3044\u65b9\u6cd5\u3092\u6559\u3048\u3066";       // tell me the payment method
const ASK_PAID = "\u6709\u6599\u3067\u3059\u304b";                                          // is it paid
const PRICE_Q = "\u7db2\u6238\u306e\u5f35\u66ff\u3048\u306e\u4fa1\u683c\u3092\u6559\u3048\u3066\u304f\u3060\u3055\u3044"; // tell us the price of screen replacement
ok("1 the old check diverted a shop's cost answer", MONEY_WORDS_RE.test(ANSWER_COST) && FEE_INQUIRY_RE.test(ANSWER_COST));
ok("2 the narrow check lets it through", !FEE_TO_US_RE.test(ANSWER_COST));
ok("3 'how much it costs' inside an answer passes", !FEE_TO_US_RE.test(ANSWER_HOWMUCH));
ok("4 listing fee still diverts", FEE_TO_US_RE.test(ASK_LISTING));
ok("5 payment method still diverts", FEE_TO_US_RE.test(ASK_PAYMENT));
ok("6 'is it paid' still diverts", FEE_TO_US_RE.test(ASK_PAID));
ok("7 the price question counts as a price topic", askedAboutPrices(PRICE_Q));
ok("8 the narrow check is a subset of the old one", [ASK_LISTING, ASK_PAYMENT, ASK_PAID].every((s) => FEE_INQUIRY_RE.test(s)));
console.log(fails ? `fee_to_us_test: ${fails} failed` : "fee_to_us_test: all passed");
process.exit(fails ? 1 : 0);
