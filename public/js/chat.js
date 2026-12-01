// public/js/chat.js
// Chat, guessing and quick-chat messages

// Small line icons for system messages (static, trusted markup)
const CHAT_ICONS = (() => {
  const wrap = (paths) => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + paths + '</svg>';
  return {
    info: wrap('<circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><path d="M12 8h.01"/>'),
    correct_guess: wrap('<circle cx="12" cy="12" r="9"/><path d="M8 12.5l3 3 5-6"/>'),
    close_guess: wrap('<path d="M9 18h6"/><path d="M10 21h4"/><path d="M12 3a6 6 0 0 0-4 10.5c.8.8 1 1.5 1 2.5h6c0-1 .2-1.7 1-2.5A6 6 0 0 0 12 3z"/>'),
    warning: wrap('<path d="M12 3l10 18H2z"/><path d="M12 10v5"/><path d="M12 18h.01"/>'),
    reaction_like: wrap('<path d="M7 11v9H4v-9z"/><path d="M7 11l4-8a2 2 0 0 1 2 2v4h6a2 2 0 0 1 2 2.3l-1.2 6A2 2 0 0 1 17.8 20H7"/>'),
    reaction_dislike: wrap('<path d="M17 13V4h3v9z"/><path d="M17 13l-4 8a2 2 0 0 1-2-2v-4H5a2 2 0 0 1-2-2.3l1.2-6A2 2 0 0 1 6.2 4H17"/>')
  };
})();

class ChatManager {
  constructor(container, inputElement, sendBtn) {
    this.container = container;
    this.input = inputElement;
    this.sendBtn = sendBtn;
    this.onSendMessage = null;

    this.bindEvents();
  }

  bindEvents() {
    this.sendBtn.addEventListener('click', () => this.send());
    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this.send();
      }
    });
  }

  send() {
    const text = this.input.value.trim();
    if (!text) return;

    if (this.onSendMessage) {
      this.onSendMessage(text);
    }
    this.input.value = '';
    this.input.focus();
  }

  // Send a ready-made message (quick chat) without touching what is typed in the box
  sendQuick(text) {
    if (this.onSendMessage) {
      this.onSendMessage(text);
    }
  }

  appendMessage({ sender, text, isDrawer, hasGuessed, isSelf }) {
    const msgDiv = document.createElement('div');
    msgDiv.className = 'chat-msg';

    if (hasGuessed) {
      msgDiv.classList.add('chat-guessed');
    }
    if (isSelf) {
      msgDiv.classList.add('chat-self');
    }

    const senderSpan = document.createElement('span');
    senderSpan.className = 'chat-sender';
    senderSpan.textContent = sender + ': ';

    const textSpan = document.createElement('span');
    textSpan.className = 'chat-text';
    textSpan.textContent = text;

    msgDiv.appendChild(senderSpan);
    msgDiv.appendChild(textSpan);

    this.container.appendChild(msgDiv);
    this.scrollToBottom();
  }

  appendSystemMessage({ type, text }) {
    const kind = type || 'info';
    const sysDiv = document.createElement('div');
    sysDiv.className = `chat-sys chat-sys-${kind}`;

    const iconSpan = document.createElement('span');
    iconSpan.className = 'chat-sys-icon';
    iconSpan.innerHTML = CHAT_ICONS[kind] || CHAT_ICONS.info;

    // Older servers put a party emoji in front of the text: the icon is enough
    const textSpan = document.createElement('span');
    textSpan.textContent = String(text || '').replace(/^🎉\s*/u, '');

    sysDiv.appendChild(iconSpan);
    sysDiv.appendChild(textSpan);

    this.container.appendChild(sysDiv);
    this.scrollToBottom();
  }

  clear() {
    this.container.innerHTML = '';
  }

  scrollToBottom() {
    this.container.scrollTop = this.container.scrollHeight;
  }
}

window.ChatManager = ChatManager;
