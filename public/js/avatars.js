// public/js/avatars.js
// Dynamic SVG Avatar generator for BanglaScribble

const AVATAR_COLORS = [
  '#ef4444', '#f97316', '#f59e0b', '#10b981', '#06b6d4',
  '#3b82f6', '#6366f1', '#8b5cf6', '#ec4899', '#14b8a6'
];

const AVATAR_EYES = [
  // 0: Happy normal
  `<circle cx="36" cy="42" r="5" fill="#1e293b" /><circle cx="64" cy="42" r="5" fill="#1e293b" /><circle cx="38" cy="40" r="1.5" fill="#ffffff" /><circle cx="66" cy="40" r="1.5" fill="#ffffff" />`,
  // 1: Wink
  `<path d="M28 44 Q36 36 44 44" stroke="#1e293b" stroke-width="4" stroke-linecap="round" fill="none" /><circle cx="64" cy="42" r="5" fill="#1e293b" /><circle cx="66" cy="40" r="1.5" fill="#ffffff" />`,
  // 2: Sunglasses / Cool
  `<path d="M24 38 H48 V48 H24 Z M52 38 H76 V48 H52 Z M48 42 H52" fill="#0f172a" /><line x1="18" y1="40" x2="24" y2="40" stroke="#0f172a" stroke-width="3" /><line x1="76" y1="40" x2="82" y2="40" stroke="#0f172a" stroke-width="3" />`,
  // 3: Laughing / Closed eyes curved up
  `<path d="M28 42 Q36 34 44 42" stroke="#1e293b" stroke-width="4" stroke-linecap="round" fill="none" /><path d="M56 42 Q64 34 72 42" stroke="#1e293b" stroke-width="4" stroke-linecap="round" fill="none" />`,
  // 4: Big Kawaii sparkle eyes
  `<circle cx="36" cy="42" r="7" fill="#1e293b" /><circle cx="34" cy="39" r="2.5" fill="#ffffff" /><circle cx="38" cy="44" r="1" fill="#ffffff" /><circle cx="64" cy="42" r="7" fill="#1e293b" /><circle cx="62" cy="39" r="2.5" fill="#ffffff" /><circle cx="66" cy="44" r="1" fill="#ffffff" />`
];

const AVATAR_MOUTHS = [
  // 0: Happy smile
  `<path d="M38 58 Q50 72 62 58" stroke="#1e293b" stroke-width="4" stroke-linecap="round" fill="none" />`,
  // 1: Open laughing smile
  `<path d="M36 56 Q50 78 64 56 Z" fill="#e11d48" stroke="#1e293b" stroke-width="3" />`,
  // 2: Cute cat mouth :3
  `<path d="M38 60 Q44 66 50 60 Q56 66 62 60" stroke="#1e293b" stroke-width="3.5" stroke-linecap="round" fill="none" />`,
  // 3: Surprised small circle
  `<circle cx="50" cy="62" r="6" fill="#1e293b" />`,
  // 4: Big grin showing teeth
  `<path d="M34 56 Q50 74 66 56 Z" fill="#ffffff" stroke="#1e293b" stroke-width="3" /><line x1="34" y1="56" x2="66" y2="56" stroke="#1e293b" stroke-width="2" />`
];

class AvatarHelper {
  static getRandomAvatar() {
    return {
      color: AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)],
      eyes: Math.floor(Math.random() * AVATAR_EYES.length),
      mouth: Math.floor(Math.random() * AVATAR_MOUTHS.length)
    };
  }

  static renderSVG(avatarConfig, size = 64) {
    const color = avatarConfig?.color || AVATAR_COLORS[0];
    const eyesIdx = (avatarConfig?.eyes ?? 0) % AVATAR_EYES.length;
    const mouthIdx = (avatarConfig?.mouth ?? 0) % AVATAR_MOUTHS.length;

    const eyesSvg = AVATAR_EYES[eyesIdx];
    const mouthSvg = AVATAR_MOUTHS[mouthIdx];

    return `
      <svg width="${size}" height="${size}" viewBox="0 0 100 100" class="avatar-svg" xmlns="http://www.w3.org/2000/svg">
        <!-- Body / Head -->
        <circle cx="50" cy="50" r="44" fill="${color}" stroke="#0f172a" stroke-width="5" />
        <!-- Cheek blush -->
        <circle cx="26" cy="54" r="5" fill="#ff7675" opacity="0.5" />
        <circle cx="74" cy="54" r="5" fill="#ff7675" opacity="0.5" />
        <!-- Eyes -->
        ${eyesSvg}
        <!-- Mouth -->
        ${mouthSvg}
      </svg>
    `;
  }
}

// Attach to window
window.AvatarHelper = AvatarHelper;
window.AVATAR_COLORS = AVATAR_COLORS;
