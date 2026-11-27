// public/js/chat.js
// Chat and guessing interface with Bengali helper support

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
    const sysDiv = document.createElement('div');
    sysDiv.className = `chat-sys chat-sys-${type || 'info'}`;

    const iconSpan = document.createElement('span');
    iconSpan.className = 'chat-sys-icon';
    if (type === 'correct_guess') iconSpan.textContent = '🎉 ';
    else if (type === 'close_guess') iconSpan.textContent = '💡 ';
    else if (type === 'warning') iconSpan.textContent = '⚠️ ';
    else iconSpan.textContent = '📢 ';

    const textSpan = document.createElement('span');
    textSpan.textContent = text;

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

  // Insert character into input at cursor
  insertChar(char) {
    const start = this.input.selectionStart;
    const end = this.input.selectionEnd;
    const val = this.input.value;
    this.input.value = val.substring(0, start) + char + val.substring(end);
    this.input.focus();
    this.input.selectionStart = this.input.selectionEnd = start + char.length;
  }
}

window.ChatManager = ChatManager;
