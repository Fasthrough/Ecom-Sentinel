// content.js
// ================================
// E-Com Sentinel: Content Script (Enhanced with Safe Rating Extraction, Summary Display, Minimize, and Caching)
// ================================

console.log("E-Com Sentinel: Content script loaded. Injecting page script...");

let hasRunOnThisPage = false;
let currentUrl = document.location.href;

// --- STEP 1: Inject the Page-Context Script ---
const script = document.createElement("script");
script.src = chrome.runtime.getURL("page-context-script.js");
(document.head || document.documentElement).appendChild(script);

// Ensure the script runs only AFTER the injected page script is ready
script.onload = () => {
  console.log(
    "E-Com Sentinel: Page script injected successfully. Starting timers."
  );
  script.remove();

  // --- STEP 2: Reliable Trigger Logic for SPAs ---
  setInterval(() => {
    if (currentUrl !== document.location.href) {
      currentUrl = document.location.href;
      hasRunOnThisPage = false;
      hideUI();

      chrome.runtime.sendMessage({ action: "getState" }, (response) => {
        if (response && response.isEnabled) {
          setTimeout(() => {
            main();
            extractSafeRating(); // NEW: Extract safe rating too
          }, 1000);
        }
      });
    }
  }, 2000);

  // --- STEP 3: Initial Run on First Page Load ---
  chrome.runtime.sendMessage({ action: "getState" }, (response) => {
    if (response && response.isEnabled) {
      setTimeout(() => {
        main();
        extractSafeRating(); // NEW: Extract safe rating too
      }, 3000);
    }
  });
};

// ================================
// NEW: Safe Rating Extraction Functions
// ================================
function extractSafeRating() {
  let rating = null;
  let count = null;
  let source = null;

  // Method 1: JSON-LD (Safest)
  rating = getRatingFromJSONLD();
  if (rating) {
    source = "JSON-LD";
    count = getRatingCountFromJSONLD();
    console.log(`⭐️ Found rating via JSON-LD: ${rating} (${count} reviews)`);
  }

  // Method 2: Meta tags (if JSON-LD not found)
  if (!rating) {
    rating = getRatingFromMeta();
    if (rating) {
      source = "Meta Tags";
      console.log(`⭐️ Found rating via Meta Tags: ${rating}`);
    }
  }

  // Method 3: Microdata (if others not found)
  if (!rating) {
    rating = getRatingFromMicrodata();
    if (rating) {
      source = "Microdata";
      console.log(`⭐️ Found rating via Microdata: ${rating}`);
    }
  }

  // Method 4: Open Graph (if others not found)
  if (!rating) {
    rating = getRatingFromOpenGraph();
    if (rating) {
      source = "Open Graph";
      console.log(`⭐️ Found rating via Open Graph: ${rating}`);
    }
  }

  // Send result to background
  if (rating) {
    chrome.runtime.sendMessage({
      action: "ratingFound",
      rating: rating,
      count: count,
      source: source,
    });
  } else {
    chrome.runtime.sendMessage({
      action: "clearRating",
    });
  }
}

// Safe Rating Extraction Methods (all safe, no DOM scraping)
function getRatingFromJSONLD(doc = document) {
  const scripts = doc.querySelectorAll('script[type="application/ld+json"]');

  for (const script of scripts) {
    try {
      const json = JSON.parse(script.textContent);

      const rating =
        json.aggregateRating?.ratingValue ||
        json.starRating?.ratingValue ||
        json.reviewRating?.ratingValue ||
        json.rating?.value ||
        json.aggregateRating?.average;

      if (rating && !isNaN(parseFloat(rating))) {
        return parseFloat(rating);
      }
    } catch (e) {
      continue;
    }
  }
  return null;
}

function getRatingCountFromJSONLD(doc = document) {
  const scripts = doc.querySelectorAll('script[type="application/ld+json"]');

  for (const script of scripts) {
    try {
      const json = JSON.parse(script.textContent);

      const count =
        json.aggregateRating?.reviewCount ||
        json.aggregateRating?.ratingCount ||
        json.reviewCount;

      if (count && !isNaN(parseInt(count))) {
        return parseInt(count);
      }
    } catch (e) {
      continue;
    }
  }
  return null;
}

function getRatingFromMeta() {
  const metaRating = document.querySelector('meta[name="rating"]');
  if (metaRating) {
    const value = parseFloat(metaRating.getAttribute("content"));
    if (!isNaN(value)) return value;
  }
  return null;
}

function getRatingFromOpenGraph() {
  const ogRating = document.querySelector('meta[property="og:rating:value"]');
  if (ogRating) {
    const value = parseFloat(ogRating.getAttribute("content"));
    if (!isNaN(value)) return value;
  }
  return null;
}

function getRatingFromMicrodata() {
  const ratingElement = document.querySelector('[itemprop="ratingValue"]');
  if (ratingElement) {
    const value = parseFloat(ratingElement.textContent);
    if (!isNaN(value)) return value;
  }
  return null;
}

// Listen for DOM changes (in case structured data loads dynamically)
const observer = new MutationObserver(() => {
  extractSafeRating();
});

observer.observe(document.body, {
  childList: true,
  subtree: true,
});

// ================================
// MAIN LOGIC (Updated for Caching)
// ================================
async function main() { // Make main async
  if (hasRunOnThisPage) return;

  // Only run on Shopee product pages
  if (!currentUrl.includes("/product/") && !currentUrl.includes("-i.")) {
    console.log("E-Com Sentinel: Not a product page. Skipping analysis.");
    return;
  }

  hasRunOnThisPage = true;
  console.log("E-Com Sentinel: Product page detected. Checking for cached analysis...");

  displayLoadingUI();

  // NEW: Check for cached analysis result first
  const cachedResult = await getCachedAnalysis(currentUrl);
  if (cachedResult) {
      console.log("E-Com Sentinel: Using cached analysis result.");
      // Store result for popup access (using URL as key) - SAME AS BEFORE
      const dataToSave = { ...cachedResult, timestamp: Date.now() };
      chrome.storage.local.set({ [currentUrl]: dataToSave });

      displaySummaryUI(cachedResult); // Display the cached result
      return; // Exit early if cached result is used
  }

  console.log("E-Com Sentinel: No cached result found. Running new analysis...");

  const ids = getProductIdsFromUrl();
  if (!ids) {
    displayVerdictUI({
      riskLevel: "Inconclusive",
      reason: "Not a valid product page.",
    });
    return;
  }

  // Build Shopee review API URL (Still only 1-star)
  const oneStarUrl =`https://shopee.ph/api/v2/item/get_ratings?itemid=${ids.itemID}&shopid=${ids.shopID}&type=1&limit=43&offset=0`;

  // Send request to page context (avoids CORS restriction)
  window.postMessage(
    { type: "SENTINEL_FETCH_COMMAND", payload: oneStarUrl },
    "*"
  );
}

// NEW: Function to get cached analysis result from chrome.storage.local
async function getCachedAnalysis(url) {
    const result = await chrome.storage.local.get([url]);
    const cachedData = result[url];

    // Check if data exists and is not expired (e.g., cache for 1 hour = 3600000 ms)
    const cacheExpiryTime = 3600000; // 1 hour in milliseconds
    if (cachedData && (Date.now() - cachedData.timestamp < cacheExpiryTime)) {
        console.log("E-Com Sentinel: Cache hit for URL:", url);
        return cachedData; // Return the cached data object
    } else {
        console.log("E-Com Sentinel: Cache miss for URL:", url);
        return null; // No valid cached data found
    }
}

// ================================
// EVENT LISTENER: Data from page script
// ================================
window.addEventListener("message", (event) => {
  if (
    event.source !== window ||
    !event.data ||
    event.data.type !== "SENTINEL_REVIEWS"
  )
    return;

  console.log(
    "E-Com Sentinel: Captured 1-star review data, forwarding to background."
  );

  chrome.runtime.sendMessage(
  { action: "processReviews", payload: event.data.payload }, // Keep action name
  async (finalResult) => { // Make callback async to handle storage
      if (chrome.runtime.lastError) {
        console.error("Content script: Error receiving analysis result:", chrome.runtime.lastError);
        displayVerdictUI({
          riskLevel: "Error",
          reason: "Analysis timed out or failed.",
          trustScore: null,
        });
        return;
      }

      // NEW: Save the result to chrome.storage.local with the URL as the key
      // This will overwrite any previous cached result for this URL
      const dataToSave = { ...finalResult, timestamp: Date.now() };
      await chrome.storage.local.set({ [currentUrl]: dataToSave });

      console.log("E-Com Sentinel: Analysis result saved to cache for URL:", currentUrl);

      displaySummaryUI(finalResult); // NEW: Display the summary instead of old verdict
    }
  );
});

// ================================
// HELPER FUNCTIONS (Your existing code)
// ================================
function getProductIdsFromUrl() {
  const pathParts = window.location.pathname.split("/");
  let shopID, itemID;

  if (pathParts[1] === "product" && pathParts.length >= 4) {
    shopID = pathParts[2];
    itemID = pathParts[3];
  } else {
    const lastPart =
      pathParts[pathParts.length - 1] || pathParts[pathParts.length - 2];
    if (lastPart && lastPart.includes(".")) {
      const ids = lastPart.split(".").slice(-2);
      if (ids.length === 2 && /^\d+$/.test(ids[0]) && /^\d+$/.test(ids[1])) {
        shopID = ids[0];
        itemID = ids[1];
      }
    }
  }

  return shopID && itemID ? { shopID, itemID } : null;
}

// ================================
// UI FUNCTIONS (Updated to show summary and save for popup, with minimize)
// ================================
function hideUI() {
  const banner = document.getElementById("ecom-sentinel-banner");
  if (banner) banner.remove();
}

function displayLoadingUI() {
  hideUI();
  const banner = document.createElement("div");
  banner.id = "ecom-sentinel-banner";
  banner.style.cssText = `
        position: fixed;
        top: 0;
        left: 0;
        right: 0;
        background: #f8f9fa;
        color: #333;
        padding: 12px;
        text-align: center;
        z-index: 9999;
        font-size: 15px;
        box-shadow: 0 2px 4px rgba(0,0,0,0.1);
    `;
  banner.innerHTML = `
        <div style="display:flex;align-items:center;justify-content:center;gap:8px;">
            <span>🔍</span>
            <span><strong>E-Com Sentinel</strong> is analyzing 1-star reviews...</span>
        </div>
    `;
  document.body.prepend(banner);
}

// NEW: UI Function to display the 1-star summary on the page (or just save for popup), with minimize
function displaySummaryUI(result) {
  hideUI(); // Remove loading banner

  if (result.error) {
      const banner = document.createElement("div");
      banner.id = "ecom-sentinel-banner";
      banner.style.cssText = `
          position: fixed;
          top: 0;
          left: 0;
          right: 0;
          background: #dc3545; /* Red for error */
          color: white;
          padding: 15px;
          text-align: center;
          z-index: 9999;
          font-size: 16px;
          font-weight: bold;
          box-shadow: 0 2px 4px rgba(0,0,0,0.2);
      `;
      banner.innerHTML = `
          <div style="display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:10px;">
              <span>❌</span>
              <span>🛡️ E-Com Sentinel | Error</span>
              <span>•</span>
              <span style="font-weight:normal;">${result.error}</span>
          </div>
      `;
      document.body.prepend(banner);
      return;
  }

  // Store result for popup access (using URL as key) - ALREADY DONE IN MESSAGE HANDLER

  // Display a brief summary on the page
  const banner = document.createElement("div");
  banner.id = "ecom-sentinel-banner";

  // NEW: Determine color/icon/text based on the RISK LEVEL returned by the background script
  // This risk level is calculated using the Bayesian Trust Score formula
  let bgColor, icon, riskText;

  // Use the riskLevel provided by the background script (calculated using Bayesian score)
  if (result.riskLevel === "High Risk") {
      bgColor = "#dc3545"; // Red
      icon = "⚠️";
      riskText = "High Risk";
  } else if (result.riskLevel === "Medium Risk") {
      bgColor = "#ffc107"; // Yellow
      icon = "⚠️";
      riskText = "Medium Risk";
  } else if (result.riskLevel === "Low Risk") {
      bgColor = "#28a745"; // Green
      icon = "✅";
      riskText = "Low Risk";
  } else { // Inconclusive, Error, or undefined
      bgColor = "#6c757d"; // Grey
      icon = "ℹ️";
      riskText = result.riskLevel || "Unknown";
  }

  banner.style.cssText = `
        position: fixed;
        top: 0;
        left: 0;
        right: 0;
        background: ${bgColor};
        color: white;
        padding: 15px;
        text-align: center;
        z-index: 9999;
        font-size: 16px;
        font-weight: bold;
        box-shadow: 0 2px 4px rgba(0,0,0,0.2);
        display: flex; /* NEW: Use flexbox for layout */
        align-items: center; /* NEW: Vertically center content */
        justify-content: space-between; /* NEW: Space content and button */
    `;

  // NEW: Create the content part of the banner (left side)
  const bannerContent = document.createElement("div");
  bannerContent.style.cssText = `
        display: flex;
        align-items: center;
        justify-content: center; /* Center the main content */
        flex: 1; /* Take up available space */
        gap: 10px; /* Space between elements */
        min-width: 0; /* Allow shrinking */
    `;
  bannerContent.innerHTML = `
        <span>${icon}</span>
        <span>🛡️ E-Com Sentinel | ${riskText}</span>
        <span>•</span>
        <span style="font-weight:normal; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis;">${result.summary ? result.summary.substring(0, 100) + "..." : "Analysis Complete"}</span>
        <span>•</span>
        <span style="border:1px solid white;border-radius:5px;padding:2px 6px;font-size:12px;">Trust Score: ${result.trustScore ? result.trustScore.toFixed(1) + '%' : 'N/A'}</span>
    `;

  // NEW: Create the minimize button (right side)
  const minimizeButton = document.createElement("button");
  minimizeButton.textContent = "−"; // Minus sign
  minimizeButton.style.cssText = `
        background: none;
        border: 1px solid white;
        color: white;
        border-radius: 50%;
        width: 24px;
        height: 24px;
        font-size: 16px;
        font-weight: bold;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: center;
        margin-left: 10px; /* Space from content */
    `;

  // NEW: Add click event to minimize the banner
  minimizeButton.addEventListener("click", (e) => {
      e.stopPropagation(); // Prevent event bubbling if needed
      banner.style.display = "none"; // Hide the banner
      // Optionally, you could store the minimized state in chrome.storage.local for persistence
  });

  // NEW: Assemble the banner
  banner.appendChild(bannerContent);
  banner.appendChild(minimizeButton);

  document.body.prepend(banner);
}
