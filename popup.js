document.addEventListener('DOMContentLoaded', () => {
    
    // --- STATE VARIABLES ---
    let currentAnalysisData = null; // Store the full analysis result (Trust Score, Summary, Top 3)


    // --- DOM ELEMENTS ---
    const views = {
        disabled: document.getElementById('view-disabled'),
        loading: document.getElementById('view-loading'),
        idle: document.getElementById('view-idle'),
        dashboard: document.getElementById('view-dashboard'),
        findings: document.getElementById('view-findings'),
        terms: document.getElementById('view-terms-conditions')
    };

    const masterSwitch = document.getElementById('master-switch');
    
    // Navigation Buttons
    const btnGoFindings = document.getElementById('btn-go-findings');
    const btnBack = document.getElementById('btn-back');
    const btnTerms = document.getElementById('btn-terms-conditions');
    const btnBackTerms = document.getElementById('btn-back-terms'); 


    // NEW: Summary DOM Elements (in Findings View)
    const summarySection = document.getElementById('summary-section');
    const summaryTextElement = document.getElementById('summary-text');
    const sentimentTextElement = document.getElementById('sentiment-text');
    const topIssuesListElement = document.getElementById('top-issues-list'); 


    // --- INITIALIZATION ---
    chrome.storage.sync.get(["extensionEnabled"], (result) => {
        const isEnabled = result.extensionEnabled !== false; 
        masterSwitch.checked = isEnabled;
        if (!isEnabled) showView('disabled');
        else initApp();
    });

    // --- EVENT LISTENERS ---
    
    // 1. Master Switch
    masterSwitch.addEventListener('change', (e) => {
        const isEnabled = e.target.checked;
        chrome.storage.sync.set({ extensionEnabled: isEnabled });
        if (isEnabled) initApp();
        else showView('disabled');
    });

    // 2. View Navigation
    btnGoFindings.addEventListener('click', () => {
        showView('findings');
        renderFindingsPage(); // Renders summary and top 3 issues
    });

    btnBack.addEventListener('click', () => showView('dashboard'));
    
    // NEW: 4. Terms & Conditions Navigation
    if(btnTerms) btnTerms.addEventListener('click', () => showView('terms'));
    if(btnBackTerms) btnBackTerms.addEventListener('click', () => {
        const dashboardHasData = !document.getElementById('trust-score-val').textContent.includes('--');
        if (dashboardHasData && !views.dashboard.classList.contains('hidden')) {
            showView('dashboard');
        } else if (dashboardHasData && !views.findings.classList.contains('hidden')) {
            showView('findings'); // Show findings if we were there
        } else {
            initApp(); // Go back to initial state if no data
        }
    });


    // --- CORE LOGIC ---

    function showView(viewId) {
        Object.values(views).forEach(el => {
            if(el) el.classList.add('hidden');
        });
        if(views[viewId]) views[viewId].classList.remove('hidden');
    }

    function initApp() {
        showView('loading');

        chrome.runtime.sendMessage({ action: "getLatestAnalysis" }, (response) => {
            console.log("POPUP: Raw response from background:", response); // Debug line
            if (chrome.runtime.lastError) {
                console.error(chrome.runtime.lastError);
                showView('idle'); 
                return;
            }

            if (response) {
                console.log("POPUP: Processing response...");
                processAndRender(response); // NEW: Pass the enhanced response
            } else {
                console.log("POPUP: No analysis data available from background.");
                showView('idle');
            }
        });
    }

    function loadData(url, tabTitle) {
        showView('loading');
        chrome.storage.local.get([url], (result) => {
            if (result[url] && (Date.now() - result[url].timestamp < 3600000)) { // 1 hour cache
                processAndRender(result[url], url, tabTitle);
            } else {
                const listener = (changes) => {
                    if (changes[url]) {
                        processAndRender(changes[url].newValue, url, tabTitle);
                        chrome.storage.onChanged.removeListener(listener);
                    }
                };
                chrome.storage.onChanged.addListener(listener);
                
                chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
                    if (tabs[0]) {
                    chrome.scripting.executeScript({
                        target: { tabId: tabs[0].id },
                        files: ['content.js']
                    });
                    }
                });
            }
        });
    }

    function processAndRender(data) {
        // Store the entire analysis result (Trust Score, Summary, Top 3)
        currentAnalysisData = data;

        // NEW: Check if the data contains a trust score to determine which view to show first
        if (data.trustScore !== null) {
            renderDashboard(data); // Renders dashboard with Trust Score
        } else {
             // If no trust score (e.g., inconclusive/error), go directly to findings
                showView('findings');
             renderFindingsPage(); // Renders summary section with error/inconclusive message
        }
    }

    function renderDashboard(data) {
        showView('dashboard');
        
        // Extract values safely from the new data structure
        const trustScore = data.trustScore !== null ? Math.round(data.trustScore) : 0;
        const riskLevel = data.riskLevel || "Unknown";
        const rating = data.original_rating !== null ? data.original_rating : "--"; // Use original_rating from enhanced data
        const reviewCount = data.original_count !== null ? data.original_count : "--"; // Use original_count from enhanced data

        // Update Text
        document.getElementById('trust-score-val').textContent = trustScore;
        document.getElementById('risk-badge').textContent = riskLevel;
        document.getElementById('verdict-summary').textContent = (data.reason || "").split('|')[0];
        document.getElementById('shopee-rating').textContent = rating;
        document.getElementById('total-reviews').textContent = reviewCount;

        updateTheme(trustScore);
    }

    function renderFindingsPage() {
        showView('findings');

        if (currentAnalysisData) {
            // Populate Summary Section
            summaryTextElement.textContent = currentAnalysisData.summary || "No summary available.";
            sentimentTextElement.textContent = currentAnalysisData.sentiment_in_1star || "N/A";

            // Populate Top 3 Issues as a Bar Chart
            const topIssuesChartContainer = document.getElementById('top-issues-chart');
            topIssuesChartContainer.innerHTML = ""; // Clear any previous content

            if (currentAnalysisData.top_3_issues && currentAnalysisData.top_3_issues.length > 0) {
                // Find the maximum count for scaling the bars
                const maxCount = Math.max(...currentAnalysisData.top_3_issues.map(issue => parseInt(issue.split('(')[1].replace(')', ''))));

                currentAnalysisData.top_3_issues.forEach(issueStr => {
                    // Parse the issue name and count from the string (e.g., "Damaged (4)")
                    const match = issueStr.match(/^(.+?)\s*\((\d+)\)$/);
                    if (!match) return; // Skip if format is unexpected

                    const issueName = match[1];
                    const count = parseInt(match[2]);

                    // Create the bar chart item container
                    const chartItem = document.createElement("div");
                    chartItem.className = "bar-chart-item";

                    // Create the label
                    const label = document.createElement("div");
                    label.className = "bar-chart-label";
                    label.textContent = issueName;

                    // Create the bar container
                    const barContainer = document.createElement("div");
                    barContainer.className = "bar-chart-bar-container";

                    // Create the actual bar (scaled based on maxCount)
                    const bar = document.createElement("div");
                    bar.className = "bar-chart-bar";
                    // Calculate width percentage (scale to 100%)
                    const barWidth = maxCount > 0 ? (count / maxCount) * 100 : 0;
                    bar.style.width = `${barWidth}%`;

                    // Create the value display
                    const value = document.createElement("div");
                    value.className = "bar-chart-value";
                    value.textContent = count;

                    // Assemble the chart item
                    barContainer.appendChild(bar);
                    chartItem.appendChild(label);
                    chartItem.appendChild(barContainer);
                    chartItem.appendChild(value);

                    // Add to the container
                    topIssuesChartContainer.appendChild(chartItem);
                });
            } else {
                // If no issues, show a message
                const noIssuesMessage = document.createElement("div");
                noIssuesMessage.style.padding = "10px";
                noIssuesMessage.style.fontSize = "13px";
                noIssuesMessage.style.color = "#2980b9";
                noIssuesMessage.textContent = "No significant issues identified.";
                topIssuesChartContainer.appendChild(noIssuesMessage);
            }

            summarySection.classList.remove('hidden'); // Ensure summary section is visible
        } else {
            // If no data, show a message or hide the section (or go back to idle?)
            summaryTextElement.textContent = "No analysis data loaded.";
            sentimentTextElement.textContent = "N/A";
            const topIssuesChartContainer = document.getElementById('top-issues-chart');
            topIssuesChartContainer.innerHTML = `<div style="padding: 10px; font-size: 13px; color: #2980b9;">Error: Data not found.</div>`;
            summarySection.classList.remove('hidden');
        }
    }

    function updateTheme(score) {
        const ring = document.getElementById('score-ring');
        const badge = document.getElementById('risk-badge');
        
        const colors = { safe: "#10b981", warn: "#f59e0b", danger: "#ef4444" };
        let color = colors.safe;
        let bg = "#d1fae5"; let text = "#065f46";

        if (score < 50) { color = colors.danger; bg = "#fee2e2"; text = "#991b1b"; }
        else if (score < 75) { color = colors.warn; bg = "#fef3c7"; text = "#92400e"; }

        if(ring) {
            ring.style.stroke = color;
            const circumference = 377;
            const offset = circumference - (score / 100) * circumference;
            ring.style.strokeDashoffset = offset;
        }
        
        if(badge) {
            badge.style.backgroundColor = bg;
            badge.style.color = text;
        }
    }

    // popup.js
// (Keep all existing code up to the initApp function)

function initApp() {
    showView('loading');

    // NEW: Fetch the cached result directly from chrome.storage.local using the tab's URL
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        if (tabs[0] && tabs[0].url) {
            const currentTabUrl = tabs[0].url;
            console.log("POPUP: Fetching cached analysis for URL:", currentTabUrl);

            chrome.storage.local.get([currentTabUrl], (result) => {
                const cachedData = result[currentTabUrl];

                if (cachedData) {
                    console.log("POPUP: Found cached analysis in storage:", cachedData);
                    processAndRender(cachedData); // Pass the cached data
                } else {
                    console.log("POPUP: No cached analysis found in storage for this URL.");
                    // NEW: If no cached data, you could either show an "idle" state
                    // or trigger a new analysis via content script (more complex).
                    // For now, let's show idle if no cache.
                    showView('idle');
                }
            });
        } else {
            console.log("POPUP: Could not get the current tab's URL.");
            showView('idle');
        }
    });
}
});