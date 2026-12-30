// Runs in the page. Returns visible elements whose own text falls below WCAG AA on a solid ground.
// Skips decorative text, disabled controls (exempt in WCAG) and text on or filled by a gradient.
export function lowContrastText(selector) {
  const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgba = (color) => {
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = color;
    context.fillRect(0, 0, 1, 1);
    const [red, green, blue, alpha] = context.getImageData(0, 0, 1, 1).data;
    return [red, green, blue, alpha / 255];
  };
  const luminance = (color) => {
    const [red, green, blue] = color.map((value) => {
      const channel = value / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  };
  const ground = (element) => {
    for (let node = element; node; node = node.parentElement) {
      const color = rgba(getComputedStyle(node).backgroundColor);
      if (color[3] > 0.95) return color.slice(0, 3);
    }
    return [255, 255, 255];
  };
  const failures = [];
  for (const element of document.querySelectorAll(selector)) {
    const text = [...element.childNodes]
      .filter((node) => node.nodeType === Node.TEXT_NODE)
      .map((node) => node.textContent.trim())
      .join(' ')
      .trim();
    if (!text || !element.getClientRects().length) continue;
    if (element.closest('[aria-hidden="true"], fieldset:disabled')) continue;
    const style = getComputedStyle(element);
    if (style.backgroundImage !== 'none' && rgba(style.backgroundColor)[3] < 0.95) continue;
    const back = ground(element);
    const [red, green, blue, alpha] = rgba(style.color);
    const front = [red, green, blue].map((value, i) => value * alpha + back[i] * (1 - alpha));
    const [dark, light] = [luminance(front), luminance(back)].sort((a, b) => a - b);
    const ratio = (light + 0.05) / (dark + 0.05);
    if (ratio < 4.5) failures.push(`${text} (${ratio.toFixed(2)}:1)`);
  }
  return failures;
}
