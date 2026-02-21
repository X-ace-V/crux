// popup.js
const statusDot = document.getElementById('status-dot');
const statusText = document.getElementById('status-text');
const reconnectBtn = document.getElementById('reconnect-btn');

function updateUI(status) {
  statusDot.className = 'status-dot ' + status;

  switch (status) {
    case 'connected':
      statusText.textContent = 'Connected';
      reconnectBtn.textContent = 'Reconnect';
      reconnectBtn.disabled = false;
      break;
    case 'connecting':
      statusText.textContent = 'Connecting...';
      reconnectBtn.textContent = 'Connecting...';
      reconnectBtn.disabled = true;
      break;
    case 'disconnected':
    case 'error':
    default:
      statusText.textContent = 'Disconnected';
      reconnectBtn.textContent = 'Connect';
      reconnectBtn.disabled = false;
      break;
  }
}

// Get initial status
chrome.runtime.sendMessage({ type: 'get_status' }, (response) => {
  if (response && response.status) {
    updateUI(response.status);
  }
});

// Listen for status updates
chrome.runtime.onMessage.addListener((message) => {
  if (message.type === 'status_update') {
    updateUI(message.status);
  }
});

// Reconnect button
reconnectBtn.addEventListener('click', () => {
  updateUI('connecting');
  chrome.runtime.sendMessage({ type: 'reconnect' }, (response) => {
    // Status will be updated via status_update message
  });
});
