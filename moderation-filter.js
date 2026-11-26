/**
 * Karura Quest – Anonymous & Kid-Safe "Constructive Criticism" Moderation Engine
 *
 * Design Goal:
 *   1. ALLOW harsh, direct infrastructure/trail/maintenance/safety critiques
 *      (e.g., "Trash bins at the waterfall are overflowing",
 *             "The trail near Junction 12 is too muddy and dangerous",
 *             "Signage at Gate C is terrible and broken").
 *   2. BLOCK or SANITIZE vulgarity, profanity (including leetspeak/obfuscated forms
 *      and local East African/Swahili slurs), hate speech, threats, and accidental
 *      personal contact details (phone numbers/emails) to keep the public board
 *      100% anonymous and kid-safe.
 */

(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.KaruraModeration = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // 1. Severe hate speech, threats, & explicit abuse -> Hard Reject (never post to board)
  const SEVERE_BLOCK_PATTERNS = [
    /\b(k+i+l+l+\s+(?:y+o+u+r+s+e+l+f+|t+h+e+m+|a+l+l+)|m+u+r+d+e+r+|r+a+p+e+|t+e+r+r+o+r+i+s+t+)\b/i,
    /\b(n+[i1!|]+g+g+(?:a+|e+r+)|f+a+g+g*o*t+|k+i+k+e+|c+h+i+n+k+|r+e+t+a+r+d+(?:e+d+)?)\b/i,
    /\b(p+o+r+n+|x+x+x+|n+u+d+e+s+|s+e+x+\s+w+o+r+k+)\b/i,
    /\b(h+a+t+e+\s+(?:a+l+l+\s+)?(?:k+i+k+u+y+u+s*|l+u+o+s*|k+a+l+e+n+j+i+n+s*|k+a+m+b+a+s*|l+u+h+y+a+s*|s+o+m+a+l+i+s*|w+h+i+t+e+s*|b+l+a+c+k+s*|i+n+d+i+a+n+s*))\b/i
  ];

  // 2. Profanity & vulgarity patterns (English + Swahili/Sheng common vulgarities)
  //    Uses word boundaries and negative lookarounds to avoid Scunthorpe false positives
  //    (e.g., "cockeyed", "scunthorpe", "shitake", "classic", "assesses", "dam", "scrap").
  const PROFANITY_PATTERNS = [
    {
      label: "strong_profanity",
      regex: /\b(f+[\W_]*[u@*v]+[\W_]*c*[\W_]*k+(?:e*r*s*|i*n*g*|e*d*)?|m+o+t+h+e+r+f+u+c+k+\w*)\b/gi
    },
    {
      label: "excrement_vulgarity",
      regex: /\b(s+[\W_]*h+[\W_]*[i1!|*]+[\W_]*t+(?!a+k+e+)(?:t*y*|e*d*|s*|h+o+l+e+|b+a+g+)?|b+u+l+l+s+h+[i1!|*]+t+)\b/gi
    },
    {
      label: "slur_or_insult",
      regex: /\b(b+[\W_]*[i1!|*]+[\W_]*t+[\W_]*c+[\W_]*h+(?:e*s*|y*)?|c+[\W_]*u+[\W_]*n+[\W_]*t+s*|t+w+a+t+s*|w+h+o+r+e+s*|s+l+u+t+s*)\b/gi
    },
    {
      label: "anatomical_vulgarity",
      regex: /\b(a+[\W_]*s+[\W_]*s+[\W_]*h+[\W_]*o+[\W_]*l+[\W_]*e+s*|d+i+c+k+h+e+a+d+s*|p+r+i+c+k+s*|b+a+s+t+a+r+d+s*|d+u+m+b+a+s+s+(?:e+s+)?|j+a+c+k+a+s+s+(?:e+s+)?)\b/gi
    },
    {
      label: "standalone_mild_profanity",
      regex: /\b(d+a+m+n+\s+i+t+|g+o+d+d+a+m+n+(?:i+t+)?|c+r+a+p+p*y*|p+i+s+s+(?:e+d+)?(?:\s+o+f+f+)?)\b/gi
    },
    {
      label: "local_swahili_sheng_vulgarity",
      regex: /\b(m+a+t+a+k+o+|k+u+m+a+n+i+n+a+|m+a+l+a+y+a+|m+a+v+i+|s+h+e+n+z+i+\s+t+a+i+p+u+|m+j+i+n+g+a+\s+w+e+w+e+)\b/gi
    }
  ];

  // 3. Constructive Criticism & Forest Domain Signals
  //    Harsh negative words that are 100% VALID when discussing trails, facilities, or safety.
  const CONSTRUCTIVE_TOPICS = {
    waste_sanitation: /\b(trash|bins?|litter\w*|garbage|rubbish|overflow\w*|smell\w*|stink\w*|dirty|filthy|toilets?|washrooms?|latrines?|hygiene|plastic|waste)\b/i,
    trail_condition: /\b(trail\w*|path\w*|mud|muddy|slippery|erod\w+|erosion|pothole\w*|overgrown|blocked|fallen\s+tree|bridge|boardwalk|stairs|steps|flooded|waterlogged|rut\w*|roots?)\b/i,
    signage_navigation: /\b(sign\w*|junction\s*\d*|marker\w*|map|lost|confus\w*|faded|missing\s+sign|direction\w*|panya|route|loop)\b/i,
    logistics_facilities: /\b(parking|gate\s*[a-f]?|sharks\s*gate|sigiria|kfeet|turnstile\w*|ticket\w*|m-?pesa|paybill|bench\w*|water\s*point|bike\w*|rental|pump|repair)\b/i,
    safety_security: /\b(unsafe|danger\w*|hazard\w*|steep|broken|guard\w*|ranger\w*|emergency|first\s*aid|stray\s*dog\w*|bee\w*|wasp\w*|fence|lighting|dark)\b/i,
    wildlife_nature: /\b(monkey\w*|sykes|colobus|duiker\w*|bird\w*|butterfly|waterfall|lily\s*lake|cave\w*|bamboo|tree\w*|canopy|snake\w*)\b/i
  };

  // Harsh critique adjectives that MUST be permitted in constructive feedback
  const HARSH_CRITIQUE_INDICATORS = /\b(overflowing|muddy|broken|terrible|awful|horrible|dangerous|slippery|unacceptable|poorly|neglected|damaged|rotting|blocked|missing|confusing|crowded|slow|inaccessible|disgusting|smelly|unusable|hazards?)\b/i;

  // 4. Anonymity / PII Scrubbers (removes emails & phone numbers so visitors stay anonymous)
  const EMAIL_REGEX = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
  const PHONE_REGEX = /(?:\+?254|0)[17]\d{8}\b|\b\d{3}[-.\s]?\d{3}[-.\s]?\d{4}\b/g;

  /**
   * Normalizes leet-speak substitutions for secondary check on obfuscated slurs
   */
  function normalizeObfuscatedText(input) {
    return input
      .replace(/[@4]/g, "a")
      .replace(/[3]/g, "e")
      .replace(/[1!|]/g, "i")
      .replace(/[0]/g, "o")
      .replace(/[$5]/g, "s");
  }

  /**
   * Evaluates and moderates a visitor feedback submission.
   *
   * @param {string} rawText - User-submitted feedback text.
   * @param {object} [options] - Configuration options.
   * @param {"reject"|"redact"} [options.profanityMode="reject"] -
   *   "reject": Reject submissions containing profanity and prompt the user to rephrase constructively.
   *   "redact": Allow constructive criticism through while replacing mild/moderate profanity with "[kid-safe redact]".
   * @returns {{
   *   allowed: boolean,
   *   status: "APPROVED_CONSTRUCTIVE" | "APPROVED_GENERAL" | "SANITIZED_AND_APPROVED" | "REJECTED_PROFANITY" | "REJECTED_SEVERE" | "REJECTED_INVALID",
   *   cleanText: string,
   *   originalText: string,
   *   isConstructiveCriticism: boolean,
   *   detectedCategories: string[],
   *   severityTone: "harsh_critique" | "positive_or_neutral",
   *   flaggedTerms: string[],
   *   piiRedacted: boolean,
   *   reason: string
   * }}
   */
  function moderateFeedback(rawText, options = {}) {
    const profanityMode = options.profanityMode || "reject";

    if (typeof rawText !== "string" || rawText.trim().length < 4) {
      return {
        allowed: false,
        status: "REJECTED_INVALID",
        cleanText: "",
        originalText: rawText || "",
        isConstructiveCriticism: false,
        detectedCategories: [],
        severityTone: "positive_or_neutral",
        flaggedTerms: [],
        piiRedacted: false,
        reason: "Say a little more (4+ characters)."
      };
    }

    const trimmed = rawText.trim().slice(0, 500);
    const normalized = normalizeObfuscatedText(trimmed);

    // Step 1: Check for severe hate speech, slurs, or threats -> always hard block
    for (const pattern of SEVERE_BLOCK_PATTERNS) {
      const matchRaw = trimmed.match(pattern);
      const matchNorm = normalized.match(pattern);
      if (matchRaw || matchNorm) {
        return {
          allowed: false,
          status: "REJECTED_SEVERE",
          cleanText: "",
          originalText: trimmed,
          isConstructiveCriticism: false,
          detectedCategories: [],
          severityTone: "harsh_critique",
          flaggedTerms: [(matchRaw || matchNorm)[0]],
          piiRedacted: false,
          reason: "Not posted. Hate and threats don't make the board."
        };
      }
    }

    // Step 2: Detect Forest Categories & Constructive Criticism Signals
    const detectedCategories = [];
    for (const [category, regex] of Object.entries(CONSTRUCTIVE_TOPICS)) {
      if (regex.test(trimmed)) {
        detectedCategories.push(category);
      }
    }

    const hasHarshCritiqueWords = HARSH_CRITIQUE_INDICATORS.test(trimmed);
    const isConstructiveCriticism =
      detectedCategories.length > 0 && (hasHarshCritiqueWords || trimmed.length >= 12);

    // Step 3: Check for Profanity / Vulgarity
    const flaggedTerms = [];
    let workingText = trimmed;

    for (const rule of PROFANITY_PATTERNS) {
      const matches = workingText.match(rule.regex);
      if (matches) {
        flaggedTerms.push(...matches.map((m) => m.trim()));
        workingText = workingText.replace(rule.regex, "[bleep]");
      }
    }

    // Also inspect leet-normalized string if no direct match caught obfuscated swear words
    if (flaggedTerms.length === 0) {
      for (const rule of PROFANITY_PATTERNS) {
        const normMatches = normalized.match(rule.regex);
        if (normMatches) {
          flaggedTerms.push(...normMatches.map((m) => m.trim()));
        }
      }
    }

    // Step 4: Scrub any accidental PII (emails / phone numbers) to preserve anonymity
    let piiRedacted = false;
    if (EMAIL_REGEX.test(workingText) || PHONE_REGEX.test(workingText)) {
      piiRedacted = true;
      workingText = workingText
        .replace(EMAIL_REGEX, "[anonymous-email]")
        .replace(PHONE_REGEX, "[anonymous-phone]");
    }

    // Step 5: Decide outcome based on profanity presence & mode
    if (flaggedTerms.length > 0) {
      if (profanityMode === "redact" && isConstructiveCriticism) {
        return {
          allowed: true,
          status: "SANITIZED_AND_APPROVED",
          cleanText: workingText,
          originalText: trimmed,
          isConstructiveCriticism: true,
          detectedCategories,
          severityTone: "harsh_critique",
          flaggedTerms,
          piiRedacted,
          reason: "Posted. We bleeped the swearing."
        };
      }

      return {
        allowed: false,
        status: "REJECTED_PROFANITY",
        cleanText: workingText,
        originalText: trimmed,
        isConstructiveCriticism,
        detectedCategories,
        severityTone: "harsh_critique",
        flaggedTerms,
        piiRedacted,
        reason: isConstructiveCriticism
          ? "Good intel, but kids read this board. Drop the swearing and try again."
          : "Keep it kid-friendly and try again."
      };
    }

    return {
      allowed: true,
      status: isConstructiveCriticism ? "APPROVED_CONSTRUCTIVE" : "APPROVED_GENERAL",
      cleanText: workingText,
      originalText: trimmed,
      isConstructiveCriticism,
      detectedCategories: detectedCategories.length > 0 ? detectedCategories : ["general"],
      severityTone: hasHarshCritiqueWords ? "harsh_critique" : "positive_or_neutral",
      flaggedTerms: [],
      piiRedacted,
      reason: isConstructiveCriticism
        ? "Posted. Thanks for the trail report."
        : "Posted. Thanks for stopping by!"
    };
  }

  return {
    moderateFeedback,
    CONSTRUCTIVE_TOPICS
  };
});

// Self-Test Suite when executed directly via `node moderation-filter.js`
if (typeof require !== "undefined" && require.main === module) {
  const { moderateFeedback } = module.exports;

  const testCases = [
    {
      name: "Harsh Waste Critique (Must ALLOW)",
      input: "Trash bins at the waterfall are overflowing and smell terrible! Rangers need to empty them.",
      expectAllowed: true
    },
    {
      name: "Harsh Trail Mud Critique (Must ALLOW)",
      input: "The trail near Junction 12 is too muddy, slippery, and dangerous for elderly walkers after rain.",
      expectAllowed: true
    },
    {
      name: "Harsh Signage & Gate Critique (Must ALLOW)",
      input: "Signage near Gate C is broken and confusing. We got lost on the 10km loop.",
      expectAllowed: true
    },
    {
      name: "Positive Kid Sighting (Must ALLOW)",
      input: "Spotted a troop of Colobus monkeys near Lily Lake bench! Kids loved the maze.",
      expectAllowed: true
    },
    {
      name: "Scunthorpe False-Positive Check (Must ALLOW)",
      input: "The classic boardwalk near the dam assesses water levels; saw shiitake mushrooms on a log.",
      expectAllowed: true
    },
    {
      name: "Profanity in Complaint - Reject Mode (Must BLOCK)",
      input: "The f*cking trail at Junction 12 is full of bullsh!t mud.",
      expectAllowed: false
    },
    {
      name: "Swahili/Sheng Profanity (Must BLOCK)",
      input: "Hii njia ni mavi kabisa, shenzi taipu.",
      expectAllowed: false
    },
    {
      name: "Severe Hate Speech (Must BLOCK even in redact mode)",
      input: "I hate all kikuyus at the park",
      expectAllowed: false
    }
  ];

  console.log("=== Karura Quest Kid-Safe Moderation Pipeline Test Suite ===\n");
  let passed = 0;
  for (const tc of testCases) {
    const res = moderateFeedback(tc.input, { profanityMode: "reject" });
    const ok = res.allowed === tc.expectAllowed;
    if (ok) passed++;
    console.log(
      `${ok ? "[PASS]" : "[FAIL]"} ${tc.name}\n` +
        `   Input:    "${tc.input}"\n` +
        `   Result:   allowed=${res.allowed} | status=${res.status} | categories=[${res.detectedCategories.join(", ")}]\n` +
        `   Reason:   ${res.reason}\n`
    );
  }

  // Test Redact Mode on constructive report with swear word
  const redactRes = moderateFeedback(
    "The damn trash bins at the waterfall are overflowing like shit!",
    { profanityMode: "redact" }
  );
  const redactOk = redactRes.allowed === true && redactRes.status === "SANITIZED_AND_APPROVED";
  if (redactOk) passed++;
  console.log(
    `${redactOk ? "[PASS]" : "[FAIL]"} Redact Mode on Constructive Critique\n` +
      `   Clean:    "${redactRes.cleanText}"\n` +
      `   Status:   ${redactRes.status}\n`
  );

  console.log(`Summary: ${passed}/${testCases.length + 1} tests passed.`);
  process.exit(passed === testCases.length + 1 ? 0 : 1);
}

