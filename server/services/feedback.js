// server/services/feedback.js
// Validation, image checking and storage for player feedback.
const db = require('../db');
const stats = require('./stats');

let sharp = null;
try { sharp = require('sharp'); } catch (e) { console.warn('[feedback] sharp not available: screenshots are validated but not re-encoded'); }

const MAX_ORIGINAL = 2 * 1024 * 1024;  // 2 MB
const TARGET = 500 * 1024;             // ~500 KB after compression

function sniff(buf) {
  if (buf.length > 12 && buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return 'image/jpeg';
  if (buf.length > 12 && buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]))) return 'image/png';
  if (buf.length > 12 && buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP') return 'image/webp';
  return null;
}

async function processScreenshot(dataUrl) {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m) return { error: 'type' };
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > MAX_ORIGINAL) return { error: 'size' };
  const real = sniff(buf);       // trust the bytes, not the label
  if (!real) return { error: 'type' };
  if (!sharp) return buf.length <= 800 * 1024 ? { data: buf, mime: real } : { error: 'size' };
  try {
    let q = 80, out;
    do {
      out = await sharp(buf, { limitInputPixels: 50e6 }).rotate()
        .resize({ width: 1280, height: 1280, fit: 'inside', withoutEnlargement: true })
        .flatten({ background: '#ffffff' }).jpeg({ quality: q, mozjpeg: true }).toBuffer(); // also strips metadata
      q -= 15;
    } while (out.length > TARGET && q >= 35);
    return { data: out, mime: 'image/jpeg' };
  } catch (e) { return { error: 'type' }; }
}

function validate(b) {
  const name = String(b.name || '').trim().replace(/\s+/g, ' ');
  const email = String(b.email || '').trim();
  const phone = String(b.phone || '').trim();
  const message = String(b.message || '').trim();
  const errors = {};
  if (!name) errors.name = 'required'; else if (name.length > 60) errors.name = 'long';
  if (!message) errors.message = 'required'; else if (message.length < 3) errors.message = 'short'; else if (message.length > 2000) errors.message = 'long';
  if (email && (email.length > 120 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/.test(email))) errors.email = 'invalid';
  if (phone && !/^[0-9+()\-\s]{6,25}$/.test(phone)) errors.phone = 'invalid';
  return { clean: { name, email: email || null, phone: phone || null, message }, errors };
}

async function submit(body) {
  const { clean, errors } = validate(body);
  if (Object.keys(errors).length) return { ok: false, status: 400, errors };
  let shot = null;
  if (body.screenshot) {
    shot = await processScreenshot(body.screenshot);
    if (shot.error) return { ok: false, status: shot.error === 'size' ? 413 : 400, errors: { screenshot: shot.error } };
  }
  await db.query('INSERT INTO feedback (name, email, phone, message, screenshot, screenshot_mime) VALUES ($1,$2,$3,$4,$5,$6)',
    [clean.name, clean.email, clean.phone, clean.message, shot ? shot.data : null, shot ? shot.mime : null]);
  stats.log('feedback_new', `New feedback from ${clean.name}`);
  return { ok: true };
}

module.exports = { submit, validate, processScreenshot, MAX_ORIGINAL };
