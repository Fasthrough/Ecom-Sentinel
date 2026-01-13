// --- IMPORTANT: YOUR GEMINI API KEY ---
const GEMINI_API_KEY = "YOUR GEMINI API KEY";

let isEnabled = true; 
let currentRating = null; 
let latestAnalysisResult = null;

// -----------------------------------------------------------
//  Load & sync extension state
// -----------------------------------------------------------
function loadInitialState() {
  chrome.storage.sync.get(["extensionEnabled"], (result) => {
    isEnabled = result.extensionEnabled !== false;
    console.log(
      `BACKGROUND: Initial state loaded: ${isEnabled ? "ENABLED" : "DISABLED"}`
    );
  });
}

chrome.storage.onChanged.addListener((changes) => {
  if (changes.extensionEnabled !== undefined) {
    isEnabled = !!changes.extensionEnabled.newValue;
    console.log(
      `BACKGROUND: State changed to: ${isEnabled ? "ENABLED" : "DISABLED"}`
    );
  }
});

// -----------------------------------------------------------
//  NEW: Handle safe rating messages
// -----------------------------------------------------------
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === "getState") {
    sendResponse({ isEnabled, currentRating });
    return true; // Indicates async response
  } else if (message.action === "ratingFound") {
    // Store the safe rating
    currentRating = {
      rating: message.rating,
      count: message.count,
      source: message.source,
      timestamp: Date.now()
    };
    console.log(`BACKGROUND: Safe rating stored: ${message.rating} (${message.count} reviews)`);
    
    // Update popup badge
    if (message.rating) {
      chrome.action.setBadgeText({ text: message.rating.toString() });
      chrome.action.setBadgeBackgroundColor({ color: "#00FF00" });
    }
    
  } else if (message.action === "clearRating") {
    currentRating = null;
    chrome.action.setBadgeText({ text: "" });
    
  } else if (message.action === "getLatestAnalysis") {
    console.log("BACKGROUND: Popup requested latest analysis. Sending:", latestAnalysisResult);
    sendResponse(latestAnalysisResult);
    return true; // Indicates async response

  } else if (message.action === "processReviews" && isEnabled) {
    console.log("BACKGROUND: Received 1-star review data. Starting ENHANCED analysis (Bayesian + Summary)…");
    // Check if message.payload exists before modifying it (adjusting for new message structure)
    if (!message.payload) {
        console.error("BACKGROUND: Received processReviews message with no payload:", message);
        sendResponse({ riskLevel: "Error", reason: "Invalid message payload received.", trustScore: null });
        return true; // Indicates async response
    }
    // Add current rating to analysis context (on the payload object)
    message.payload.currentRating = currentRating; // <-- Use message.payload instead of message.data
    analyzeOneStarReviewsBayesianAndSummary(message.payload).then(sendResponse); // Use message.payload
    return true; // Indicates async response
}
  // Return false if not handled asynchronously
  return false; 
});

loadInitialState();
console.log("BACKGROUND: E-Com Sentinel is running and ready.");

// -----------------------------------------------------------
//  ENHANCED AI ANALYSIS ENGINE (Bayesian Trust Score + Summary + Top 3 Issues)
// -----------------------------------------------------------
const ANALYSIS_PROMPT = `
You are a professional E-commerce Fraud Detector fluent in English and Tagalog/Filipino.
Analyze a JSON array of Shopee PH product reviews.
Consider the current product rating: {{CURRENT_RATING}} ({{CURRENT_COUNT}} reviews).
For each review comment, classify it into zero or more of:
1. NonDelivery – item never arrived
2. WrongItem – received something different
3. Counterfeit – fake or not authentic
4. Damaged – arrived broken or defective

Respond ONLY with valid JSON (no code fences, no explanations).
Format:
{
  "analysis": [
    { "comment": "original text", "flags": ["NonDelivery","Damaged"] }
  ]
}
`;

const SUMMARY_PROMPT = `
You are a professional E-commerce Review Analyst fluent in English and Tagalog/Filipino.
Analyze a JSON array of Shopee PH product reviews, focusing only on the 1-star comments.
Provide a concise summary of the main reasons for the low ratings, common themes, overall sentiment (within 1-star context), and prevalent topics mentioned.
Consider the current product rating: {{CURRENT_RATING}} ({{CURRENT_COUNT}} reviews).
Respond ONLY with valid JSON (no code fences, no explanations).
Format:
{
  "summary": "A single sentence summarizing the main reason(s) for 1-star reviews.",
  "sentiment_in_1star": "negative" // e.g., "overwhelmingly negative", "frustrated", "disappointed"
}
`;

async function analyzeOneStarReviewsBayesianAndSummary(reviewsData) {
  // Add rating context to prompts
  let analysisPrompt = ANALYSIS_PROMPT;
  let summaryPrompt = SUMMARY_PROMPT;
  if (reviewsData.currentRating) {
    const ratingStr = reviewsData.currentRating.rating.toString();
    const countStr = reviewsData.currentRating.count ? reviewsData.currentRating.count.toString() : 'N/A';
    analysisPrompt = analysisPrompt.replace('{{CURRENT_RATING}}', ratingStr)
                  .replace('{{CURRENT_COUNT}}', countStr);
    summaryPrompt = summaryPrompt.replace('{{CURRENT_RATING}}', ratingStr)
                  .replace('{{CURRENT_COUNT}}', countStr);
  } else {
    analysisPrompt = analysisPrompt.replace('{{CURRENT_RATING}}', 'unknown')
                  .replace('{{CURRENT_COUNT}}', 'N/A');
    summaryPrompt = summaryPrompt.replace('{{CURRENT_RATING}}', 'unknown')
                  .replace('{{CURRENT_COUNT}}', 'N/A');
  }

  // ---------- 1. Prepare Data ----------
  if (
    !reviewsData.data ||
    !reviewsData.data.ratings ||
    reviewsData.data.ratings.length === 0
  ) {
    return {
      riskLevel: "Inconclusive",
      reason: "No 1-star reviews found for this product.",
      trustScore: null, // No score if no reviews to analyze
      summary: "No 1-star reviews found.",
      sentiment_in_1star: "neutral",
      top_3_issues: [],
      original_rating: reviewsData.currentRating?.rating || null,
      original_count: reviewsData.currentRating?.count || null,
      details: [] // No details to show
    };
  }

  const comments = reviewsData.data.ratings
    .map((r) => r.comment)
    .filter((c) => c && c.trim() !== "");
  if (comments.length === 0) {
    return {
      riskLevel: "Inconclusive",
      reason: "There are 1-star ratings, but no written comments.",
      trustScore: null, // No score if no comments to analyze
      summary: "There are 1-star ratings, but no written comments.",
      sentiment_in_1star: "neutral",
      top_3_issues: [],
      original_rating: reviewsData.currentRating?.rating || null,
      original_count: reviewsData.currentRating?.count || null,
      details: [] // No details to show
    };
  }

  console.log(
    `BACKGROUND: Analyzing ${comments.length} 1-star comments with Gemini 2.5 Flash (Analysis + Summary).`
  );

  // ---------- 2. Call Gemini for Analysis ----------
  const geminiApiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${GEMINI_API_KEY}`;

  try {
    const responseAnalysis = await fetch(geminiApiUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [
          { parts: [{ text: analysisPrompt }, { text: JSON.stringify(comments) }] },
        ],
      }),
    });

    if (!responseAnalysis.ok)
      throw new Error(`Gemini Analysis API error! Status: ${responseAnalysis.status}`);
    const aiResultAnalysis = await responseAnalysis.json();

    // ---------- 3. Clean & Parse Analysis ----------
    let rawTextAnalysis = aiResultAnalysis.candidates?.[0]?.content?.parts?.[0]?.text || "";

    rawTextAnalysis = rawTextAnalysis
      .replace(/^```json\s*/i, "")
      .replace(/^```\s*/i, "")
      .replace(/\s*```$/, "");

    let analysisData;
    try {
      analysisData = JSON.parse(rawTextAnalysis);
    } catch (err) {
      console.error("BACKGROUND: Failed to parse Gemini Analysis JSON:", err, rawTextAnalysis);
      return {
        riskLevel: "Error",
        reason: "Gemini returned invalid JSON format during analysis.",
        trustScore: null,
        summary: "An error occurred during analysis.",
        sentiment_in_1star: "neutral",
        top_3_issues: [],
        original_rating: reviewsData.currentRating?.rating || null,
        original_count: reviewsData.currentRating?.count || null,
        details: [],
        error: "Failed to parse analysis response."
      };
    }

    // ---------- 4. Calculate Risk Score for Bayesian Trust Score (using analysis results) ----------
    let riskScore = 0;
    const reasons = new Set();
    const weights = { NonDelivery: 10, Counterfeit: 10, WrongItem: 5, Damaged: 3 };
    const flagCounts = { NonDelivery: 0, Counterfeit: 0, WrongItem: 0, Damaged: 0 }; // For top 3

    if (analysisData?.analysis) {
        analysisData.analysis.forEach((item) => {
            (item.flags || []).forEach((flag) => {
                if (weights[flag]) {
                    riskScore += weights[flag];
                    flagCounts[flag] = (flagCounts[flag] || 0) + 1; // Count occurrences
                    if (flag === "NonDelivery") reasons.add("Reports of non-delivery");
                    if (flag === "Counterfeit") reasons.add("Claims of counterfeit products");
                    if (flag === "WrongItem") reasons.add("Reports of wrong item received");
                    if (flag === "Damaged") reasons.add("Reports of damaged items");
                }
            });
        });
    }

    // --- BAYESIAN TRUST SCORE CALCULATION (Using analysis results) ---
    const avgStarRating = reviewsData.currentRating?.rating || 3.0; 
    const totalRatings = reviewsData.currentRating?.count || 1; 
    const oneStarCommentCount = comments.length || 1; 

    // Constants for Bayesian average
    const C = 4.5; // Mean Rating
    const m = 100; // Min Reviews for Bayesian Adjustment

    // --- SENSITIVITY ADJUSTMENT ---
    const PENALTY_SENSITIVITY = 5.0; 

    // Step 1: Calculate the AI-driven penalty
    const penalty = (riskScore / (oneStarCommentCount * 10)) * PENALTY_SENSITIVITY;

    // Step 2: Calculate the Risk-Adjusted Rating
    const R_adjusted = Math.max(1.0, avgStarRating - penalty); 

    // Step 3: Apply the Bayesian average formula
    const bayesianRating = ((totalRatings / (totalRatings + m)) * R_adjusted) + ((m / (totalRatings + m)) * C);

    // Step 4: Convert the final 5-star rating into a 100-point Trust Score
    const finalTrustScore = (bayesianRating / 5) * 100;

    // Determine risk level based on the Bayesian trust score
    let riskLevel = "Low Risk";
    if (finalTrustScore < 50) riskLevel = "High Risk";
    else if (finalTrustScore < 75) riskLevel = "Medium Risk";

    let reasonString = Array.from(reasons).length > 0 ? Array.from(reasons).join(", ") : "No critical issues found in 1-star reviews.";

    // ---------- 5. Call Gemini for Summary ----------
    const responseSummary = await fetch(geminiApiUrl, { // Reuse URL for summary call
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [
          { parts: [{ text: summaryPrompt }, { text: JSON.stringify(comments) }] },
        ],
      }),
    });

    if (!responseSummary.ok)
      throw new Error(`Gemini Summary API error! Status: ${responseSummary.status}`);
    const aiResultSummary = await responseSummary.json();

    // ---------- 6. Clean & Parse Summary ----------
    let rawTextSummary = aiResultSummary.candidates?.[0]?.content?.parts?.[0]?.text || "";

    rawTextSummary = rawTextSummary
      .replace(/^```json\s*/i, "")
      .replace(/^```\s*/i, "")
      .replace(/\s*```$/, "");

    let summaryData;
    try {
      summaryData = JSON.parse(rawTextSummary);
    } catch (err) {
      console.error("BACKGROUND: Failed to parse Gemini Summary JSON:", err, rawTextSummary);
      // Use a default summary if parsing fails
      summaryData = {
        summary: "An error occurred while generating the summary.",
        sentiment_in_1star: "neutral"
      };
    }

    // ---------- 7. Determine Top 3 Issues from Analysis Counts ----------
    const flagCountEntries = Object.entries(flagCounts);
    flagCountEntries.sort((a, b) => b[1] - a[1]); // Sort by count descending
    const top3Issues = flagCountEntries
      .slice(0, 3) // Take top 3
      .filter(([flag, count]) => count > 0) // Only include flags that were found
      .map(([flag, count]) => `${flag} (${count})`); // Format as "FlagName (Count)"

    // ---------- 8. Combine Results (Bayesian Trust Score + Summary + Top 3 + Details) ----------
    const finalResult = {
        riskLevel, // From Bayesian trust score calculation
        reason: reasonString, // From analysis counts
        score: riskScore, // Total risk score from analysis
        details: analysisData.analysis, // Full analysis details (for potential future use in popup)
        currentRating: reviewsData.currentRating, // From input
        trustScore: finalTrustScore, // The calculated Bayesian trust score (CRITICAL!)
        debug: { // Optional: Include debug info
            originalRating: avgStarRating,
            aiPenalty: penalty,
            riskAdjustedRating: R_adjusted,
            bayesianAdjustedRating: bayesianRating
        },
        // NEW: Summary and Top Issues
        summary: summaryData.summary, // From summary call
        sentiment_in_1star: summaryData.sentiment_in_1star || "neutral", // From summary call
        top_3_issues: top3Issues, // From analysis counts
        original_rating: reviewsData.currentRating?.rating || null, // From input
        original_count: reviewsData.currentRating?.count || null, // From input
    };

    latestAnalysisResult = finalResult; // Update the global variable

    console.log("BACKGROUND: ✅ FINAL ENHANCED VERDICT:", finalResult);
    return finalResult;

  } catch (error) {
    console.error("BACKGROUND: ENHANCED AI ANALYSIS FAILED:", error);
    return {
      riskLevel: "Error",
      reason: "The analysis could not be completed.",
      trustScore: null, // Indicate failure to calculate score
      summary: "An error occurred during analysis.",
      sentiment_in_1star: "neutral",
      top_3_issues: [],
      original_rating: reviewsData.currentRating?.rating || null,
      original_count: reviewsData.currentRating?.count || null,
      details: [],
      error: "AI analysis failed."
    };
  }
}
