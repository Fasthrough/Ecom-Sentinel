window.addEventListener('message', (event) => {
  if (event.source !== window || !event.data || event.data.type !== 'SENTINEL_FETCH_COMMAND') return;
  const targetUrl = event.data.payload;
  window.fetch(targetUrl)
    .then(response => response.json())
    .then(data => window.postMessage({ type: 'SENTINEL_REVIEWS', payload: data }, '*'))
    .catch(error => console.error('E-Com Sentinel (Page Script): Fetch failed.', error));
});