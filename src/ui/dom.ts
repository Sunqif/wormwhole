/** Tiny DOM helpers to keep UI code compact and typed. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  children: (Node | string)[] = [],
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k === 'html') e.innerHTML = v;
    else e.setAttribute(k, v);
  }
  for (const c of children) e.append(c);
  return e;
}

export function corners(): HTMLElement[] {
  return [el('i', { class: 'corner tl' }), el('i', { class: 'corner br' })];
}

/** Sets text only when it changed (avoids layout thrash at 60 fps). */
export function setText(node: HTMLElement, text: string): void {
  if (node.textContent !== text) node.textContent = text;
}

/** Sets inner HTML only when it changed (internal, trusted markup only). */
export function setHtml(node: HTMLElement, html: string): void {
  if (node.dataset.html !== html) {
    node.dataset.html = html;
    node.innerHTML = html;
  }
}

export function setWidth(node: HTMLElement, pct: number): void {
  const v = `${Math.max(0, Math.min(100, pct)).toFixed(1)}%`;
  if (node.style.width !== v) node.style.width = v;
}

export function fmt(n: number, digits = 0): string {
  return n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
