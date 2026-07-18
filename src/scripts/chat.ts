export interface Message {
  role: 'user' | 'assistant';
  content: string;
  time: number;
}

export class ChatEngine {
  private messages: Message[] = [];
  private businessId: string;
  private sessionId: string;
  private container: HTMLElement;
  private leadCaptured = false;
  private visitorInfo: { referrer: string; page: string; userAgent: string };

  constructor(businessId: string, sessionId: string, container: HTMLElement) {
    this.businessId = businessId;
    this.sessionId  = sessionId;
    this.container  = container;
    this.visitorInfo = {
      referrer: document.referrer || '',
      page: window.location.href,
      userAgent: navigator.userAgent,
    };
  }

  /** Display the AI's opening greeting without calling the API */
  showGreeting(text: string) {
    this.messages.push({ role: 'assistant', content: text, time: Date.now() });
    this.render();
  }

  addUserMessage(text: string) {
    this.messages.push({ role: 'user', content: text, time: Date.now() });
    this.render();
  }

  addAiMessage(text: string) {
    this.messages.push({ role: 'assistant', content: text, time: Date.now() });
    this.render();
  }

  getHistory(): Message[] {
    return this.messages.filter(m => m.role !== 'assistant' || this.messages.indexOf(m) > 0);
  }

  /** Send the latest user message to the server-side AI endpoint */
  async getReply(onTyping: (show: boolean) => void): Promise<void> {
    onTyping(true);
    try {
      // Build the conversation history for the API (exclude the pre-set greeting at index 0)
      const history = this.messages.slice(1).map(m => ({
        role: m.role,
        content: m.content,
      }));

      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          businessId:  this.businessId,
          sessionId:   this.sessionId,
          messages:    history,
          visitorInfo: this.visitorInfo,
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Server error');

      this.addAiMessage(data.reply);

      // Check if the AI's reply or user messages contain email — auto-extract
      this.checkAndSaveLead(history);
    } catch (err: any) {
      this.addAiMessage(`Sorry, I ran into an issue: ${err.message}. Please try again.`);
    } finally {
      onTyping(false);
    }
  }

  /**
   * Scan conversation for email patterns and save lead if found.
   * This is a client-side supplement to the server-side auto-extraction.
   */
  private checkAndSaveLead(history: { role: string; content: string }[]) {
    if (this.leadCaptured) return;

    const emailRegex = /\b[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}\b/;
    for (const msg of history) {
      if (msg.role === 'user') {
        const match = msg.content.match(emailRegex);
        if (match) {
          this.saveLead(match[0]);
          return;
        }
      }
    }
  }

  /** Save a captured email to the backend */
  async saveLead(email: string, name?: string) {
    if (this.leadCaptured) return;
    this.leadCaptured = true;

    try {
      const context = this.messages
        .filter(m => m.role === 'user')
        .slice(-3)
        .map(m => m.content)
        .join(' | ');

      await fetch('/api/leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          businessId: this.businessId,
          sessionId:  this.sessionId,
          email,
          name:       name || null,
          context,
        }),
      });
    } catch {
      // Non-critical — silently fail
    }
  }

  render() {
    this.container.innerHTML = this.messages
      .map((m) => {
        const isAi  = m.role === 'assistant';
        const time  = new Date(m.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        const bubble = isAi
          ? 'bg-[#181818] border border-white/5 text-gray-200 rounded-2xl rounded-tl-none shadow-sm'
          : 'bg-gradient-to-br from-[#fa520f] to-[#ff8105] text-white rounded-2xl rounded-tr-none ml-auto shadow-sm shadow-[#fa520f]/10';

        return `<div class="flex ${isAi ? 'justify-start' : 'justify-end'} message-enter">
          <div class="max-w-[85%] space-y-1">
            <div class="px-4 py-2.5 ${bubble}">
              <p class="text-sm leading-relaxed whitespace-pre-wrap">${this.escapeHtml(m.content)}</p>
            </div>
            <p class="text-[10px] text-gray-500 font-medium tracking-wide ${isAi ? 'pl-1' : 'text-right pr-1'}">${time}</p>
          </div>
        </div>`;
      })
      .join('');

    this.container.scrollTop = this.container.scrollHeight;
  }

  showTyping() {
    const el = document.createElement('div');
    el.id    = 'typing-indicator';
    el.className = 'flex justify-start message-enter';
    el.innerHTML = `
      <div class="bg-[#181818] border border-white/5 rounded-2xl rounded-tl-none px-4 py-3 shadow-sm">
        <div class="flex gap-1.5 items-center h-4">
          <span class="w-1.5 h-1.5 rounded-full bg-[#fa520f] animate-bounce" style="animation-delay:0ms"></span>
          <span class="w-1.5 h-1.5 rounded-full bg-[#fa520f] animate-bounce" style="animation-delay:150ms"></span>
          <span class="w-1.5 h-1.5 rounded-full bg-[#fa520f] animate-bounce" style="animation-delay:300ms"></span>
        </div>
      </div>`;
    this.container.appendChild(el);
    this.container.scrollTop = this.container.scrollHeight;
  }

  hideTyping() {
    document.getElementById('typing-indicator')?.remove();
  }

  private escapeHtml(text: string): string {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }
}
