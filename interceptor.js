const script = document.createElement('script');
script.src = chrome.runtime.getURL('page-context-script.js');
(document.head || document.documentElement).appendChild(script);
script.onload = () => script.remove();