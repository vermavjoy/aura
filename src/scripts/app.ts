import { ChatEngine } from './chat';

// ─── Read business config from the page ────────────────────────────────────
const appEl      = document.getElementById('app')!;
const businessId = appEl.dataset.businessId || '';
const sessionId  = appEl.dataset.sessionId  || '';
const greeting   = appEl.dataset.greeting   || 'Hi! How can I help you today?';

// ─── DOM refs ─────────────────────────────────────────────────────────────
const chatMessages = document.getElementById('chat-messages')!;
const chatInput    = document.getElementById('chat-input') as HTMLTextAreaElement;
const sendBtn      = document.getElementById('send-btn')!;

// ─── Track visitor on page load ───────────────────────────────────────────
if (businessId && sessionId) {
  fetch('/api/visitors', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      businessId,
      sessionId,
      referrer: document.referrer || '',
      page: window.location.href,
    }),
  }).catch(() => {/* non-critical */});
}

// ─── Init chat engine ─────────────────────────────────────────────────────
const chat = new ChatEngine(businessId, sessionId, chatMessages);
chat.showGreeting(greeting);

// ─── Send message ─────────────────────────────────────────────────────────
async function sendMessage() {
  const text = chatInput.value.trim();
  if (!text) return;

  chatInput.value = '';
  chatInput.style.height = 'auto';
  sendBtn.setAttribute('disabled', '');

  chat.addUserMessage(text);

  await chat.getReply((show) => {
    if (show) chat.showTyping();
    else      chat.hideTyping();
  });

  sendBtn.removeAttribute('disabled');
}

sendBtn.addEventListener('click', () => sendMessage());
chatInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendMessage();
  }
});

// Auto-resize textarea
chatInput.addEventListener('input', () => {
  chatInput.style.height = 'auto';
  chatInput.style.height = Math.min(chatInput.scrollHeight, 120) + 'px';
});
