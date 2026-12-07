import zhFontUrl from '@fontsource/smiley-sans/files/smiley-sans-chinese-simplified-400-italic.woff2?url';

/**
 * Chinese UI typeface: Smiley Sans (得意黑, SIL OFL), a slanted, sharp-cornered sans whose
 * technical feel sits well beside Orbitron and Rajdhani. It is registered for CJK code points
 * only, so Latin text keeps the existing typefaces and Chinese falls through to this one.
 */
export function loadChineseFont(): void {
  if (typeof FontFace === 'undefined') return;
  const face = new FontFace('Smiley Sans', `url(${zhFontUrl}) format('woff2')`, {
    display: 'swap',
    unicodeRange: 'U+2E80-2FDF, U+3000-303F, U+3400-4DBF, U+4E00-9FFF, U+F900-FAFF, U+FF00-FFEF',
  });
  document.fonts.add(face);
  face.load().catch(() => undefined);
}

/** Bilingual label markup: Chinese first, English as a smaller secondary line. */
export function bi(zh: string, en: string): string {
  return `<span class="zh">${zh}</span><span class="en">${en}</span>`;
}
