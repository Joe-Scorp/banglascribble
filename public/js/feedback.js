// public/js/feedback.js  - "Feedback & Suggestions" form
(function () {
  const t = I18N.t;
  const $ = (id) => document.getElementById(id);
  const modal = $('feedback-modal');
  if (!modal) return;
  const form = $('feedback-form'), done = $('fb-done'), err = $('fb-error');
  const sendBtn = $('fb-send'), close2 = $('fb-close2');
  const fileIn = $('fb-file'), preview = $('fb-preview'), choose = $('fb-choose'), remove = $('fb-remove');
  const MAX_BYTES = 2 * 1024 * 1024;
  const OK_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
  let shotData = null;   // data URL after compression
  let openedAt = 0;
  let busy = false;

  function showError(msg) { err.textContent = msg; err.classList.toggle('hidden', !msg); }

  function open() {
    reset();
    modal.classList.remove('hidden');
    openedAt = Date.now();
    setTimeout(() => $('fb-name').focus(), 50);
  }
  function close() { modal.classList.add('hidden'); }

  function reset() {
    ['fb-name', 'fb-email', 'fb-phone', 'fb-message', 'fb-website'].forEach(id => { $(id).value = ''; });
    clearShot();
    showError('');
    form.classList.remove('hidden'); done.classList.add('hidden');
    sendBtn.classList.remove('hidden'); close2.classList.add('hidden');
    sendBtn.disabled = false; sendBtn.textContent = t('feedback.send');
    busy = false;
  }

  function clearShot() {
    shotData = null; fileIn.value = '';
    if (preview.src && preview.src.startsWith('blob:')) URL.revokeObjectURL(preview.src);
    preview.removeAttribute('src'); preview.classList.add('hidden'); remove.classList.add('hidden');
  }

  // Shrink the picture in the browser first: max 1280 px, JPEG, aiming at about 300-450 KB.
  async function compress(file) {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 1280 / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale)), h = Math.max(1, Math.round(bmp.height * scale));
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h);   // PNG transparency becomes white
    ctx.drawImage(bmp, 0, 0, w, h);
    let q = 0.82, blob;
    do {
      blob = await new Promise(res => c.toBlob(res, 'image/jpeg', q));
      q -= 0.12;
    } while (blob && blob.size > 450 * 1024 && q > 0.3);
    return blob;
  }
  const toDataUrl = (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob); });

  fileIn.addEventListener('change', async () => {
    showError('');
    const f = fileIn.files && fileIn.files[0];
    if (!f) return;
    if (!OK_TYPES.includes(f.type)) { clearShot(); return showError(t('feedback.err.type')); }
    if (f.size > MAX_BYTES) { clearShot(); return showError(t('feedback.err.size')); }
    try {
      const blob = await compress(f);
      if (!blob) throw new Error('compress');
      shotData = await toDataUrl(blob);
      preview.src = URL.createObjectURL(blob);
      preview.classList.remove('hidden'); remove.classList.remove('hidden');
    } catch (e) { clearShot(); showError(t('feedback.err.type')); }
  });
  choose.addEventListener('click', () => fileIn.click());
  remove.addEventListener('click', clearShot);

  function validate() {
    const name = $('fb-name').value.trim(), msg = $('fb-message').value.trim();
    const email = $('fb-email').value.trim(), phone = $('fb-phone').value.trim();
    if (!name) return t('feedback.err.name');
    if (name.length > 60) return t('feedback.err.nameLong');
    if (!msg) return t('feedback.err.message');
    if (msg.length < 3) return t('feedback.err.messageShort');
    if (msg.length > 2000) return t('feedback.err.messageLong');
    if (email && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/.test(email)) return t('feedback.err.email');
    if (phone && !/^[0-9+()\-\s]{6,25}$/.test(phone)) return t('feedback.err.phone');
    return '';
  }

  async function send() {
    if (busy) return;
    const problem = validate();
    if (problem) return showError(problem);
    showError('');
    busy = true; sendBtn.disabled = true; sendBtn.textContent = t('feedback.sending');
    try {
      const res = await fetch('/api/feedback', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: $('fb-name').value, email: $('fb-email').value, phone: $('fb-phone').value, message: $('fb-message').value,
          screenshot: shotData || undefined, website: $('fb-website').value, elapsed: Date.now() - openedAt
        })
      });
      const j = await res.json().catch(() => ({}));
      if (res.ok && j.ok) {
        form.classList.add('hidden'); done.classList.remove('hidden');
        sendBtn.classList.add('hidden'); close2.classList.remove('hidden');
        return;
      }
      let msg = t('feedback.err.generic');
      if (res.status === 429) msg = t('feedback.err.rate');
      else if (res.status === 503) msg = t('feedback.err.unavailable');
      else if (res.status === 413) msg = t('feedback.err.size');
      else if (j.error === 'spam') msg = t('feedback.err.wait');
      else if (j.errors) {
        const e = j.errors;
        if (e.screenshot) msg = t(e.screenshot === 'size' ? 'feedback.err.size' : 'feedback.err.type');
        else if (e.name) msg = t(e.name === 'long' ? 'feedback.err.nameLong' : 'feedback.err.name');
        else if (e.message) msg = t(e.message === 'long' ? 'feedback.err.messageLong' : (e.message === 'short' ? 'feedback.err.messageShort' : 'feedback.err.message'));
        else if (e.email) msg = t('feedback.err.email');
        else if (e.phone) msg = t('feedback.err.phone');
      }
      showError(msg);
    } catch (e) {
      showError(t('feedback.err.generic'));
    }
    busy = false; sendBtn.disabled = false; sendBtn.textContent = t('feedback.send');
  }

  $('btn-feedback').addEventListener('click', open);
  $('btn-close-feedback').addEventListener('click', close);
  close2.addEventListener('click', close);
  modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !modal.classList.contains('hidden')) close(); });
  sendBtn.addEventListener('click', send);
})();
