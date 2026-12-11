import type { Plugin } from 'vite'

// Compatibility fixes against the pinned ghostty-web 0.4.0 ESM build:
// release both document listeners and don't overwrite the system clipboard on selection.
export function ghosttyWebLifecycle(): Plugin {
  return {
    name: 'shumora-ghostty-web-lifecycle',
    enforce: 'pre',
    transform(source, id) {
      if (!id.replaceAll('\\', '/').endsWith('/ghostty-web/dist/ghostty-web.js')) return
      const replacements = [
        ['this.selectionChangedEmitter.dispose(), this.stopAutoScroll()', 'document.removeEventListener("mousedown", this.boundDocumentMouseDownHandler), this.selectionChangedEmitter.dispose(), this.stopAutoScroll()'],
        ['document.addEventListener("mousedown", (B) => {\n      this.mouseDownTarget = B.target;\n    })', 'document.addEventListener("mousedown", this.boundDocumentMouseDownHandler = (B) => {\n      this.mouseDownTarget = B.target;\n    })'],
        ['this.isOpen && typeof document < "u" && document.removeEventListener("mouseup", this.handleMouseUp)', 'typeof document < "u" && document.removeEventListener("mouseup", this.handleMouseUp)'],
        ['g && (this.copyToClipboard(g), this.selectionChangedEmitter.fire());', 'g && this.selectionChangedEmitter.fire();'],
        ['I && (this.copyToClipboard(I), this.selectionChangedEmitter.fire());', 'I && this.selectionChangedEmitter.fire();']
      ]
      for (const [original, patched] of replacements) {
        if (source.split(original).length !== 2) this.error('Ghostty Web lifecycle patch no longer matches; review the pinned dependency.')
        source = source.replace(original, patched)
      }
      return { code: source, map: null }
    }
  }
}
