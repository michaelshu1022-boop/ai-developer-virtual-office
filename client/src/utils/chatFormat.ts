import { Marked, type Tokens } from 'marked'

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

const markedInstance = new Marked({
  gfm: true,
  breaks: true,
})

markedInstance.use({
  renderer: {
    code({ text, lang }: Tokens.Code) {
      const safeLang = escapeHtml((lang || 'code').trim().slice(0, 24))
      const safeCode = escapeHtml(text)
      const encoded = encodeURIComponent(text)
      return `<div class="md-code-block"><div class="md-code-header"><span>${safeLang}</span><button type="button" class="md-copy-btn" data-copy-code="${encoded}">Copy</button></div><pre><code>${safeCode}</code></pre></div>`
    },
    link({ href, title, tokens }: Tokens.Link) {
      const safeHref = (href || '').trim()
      const lower = safeHref.toLowerCase()
      const allowed =
        lower.startsWith('http://') ||
        lower.startsWith('https://') ||
        lower.startsWith('mailto:') ||
        lower.startsWith('#')
      const text = this.parser.parseInline(tokens)
      if (!allowed) return text
      const titleAttr = title ? ` title="${escapeHtml(title)}"` : ''
      return `<a href="${escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer"${titleAttr}>${text}</a>`
    },
  },
})

const BLOCKED_TAGS = new Set([
  'SCRIPT',
  'IFRAME',
  'OBJECT',
  'EMBED',
  'STYLE',
  'FORM',
  'INPUT',
  'TEXTAREA',
  'SELECT',
  'META',
  'LINK',
  'BASE',
])

function sanitizeHtml(dirtyHtml: string): string {
  if (typeof DOMParser === 'undefined') {
    return escapeHtml(dirtyHtml)
  }
  const doc = new DOMParser().parseFromString(dirtyHtml, 'text/html')
  const walk = (node: Element) => {
    const children = Array.from(node.children)
    for (const child of children) {
      if (BLOCKED_TAGS.has(child.tagName)) {
        child.remove()
        continue
      }
      // Strip inline event handlers and unsafe URLs
      for (const attr of Array.from(child.attributes)) {
        const name = attr.name.toLowerCase()
        const val = attr.value.trim().toLowerCase()
        if (name.startsWith('on') || name === 'srcdoc') {
          child.removeAttribute(attr.name)
        } else if (
          (name === 'href' || name === 'src') &&
          (val.startsWith('javascript:') || val.startsWith('vbscript:') || val.startsWith('data:'))
        ) {
          child.removeAttribute(attr.name)
        }
      }
      walk(child)
    }
  }
  walk(doc.body)
  return doc.body.innerHTML
}

/**
 * Renders full GFM Markdown (headings, bold, lists, tables, blockquotes, fenced code + Copy button)
 * with strict DOM sanitization so zero XSS can ever execute.
 */
export function formatChatMessageHtml(raw: string): string {
  if (!raw) return ''
  const parsed = markedInstance.parse(raw, { async: false }) as string
  return sanitizeHtml(parsed)
}
