import { parse, type DefaultTreeAdapterTypes as Html } from 'parse5';

/** Parse editable artwork in a template's inert document, without loading its resources. */
export function sourceRoot(html: string) {
  const root = document.createElement('template').content.ownerDocument.createElement('html');
  root.innerHTML = html;
  return root;
}

/** Write a scene document after an explicit edit or for a standalone render. */
export const serialize = (root: Element) => `<!doctype html>\n${root.outerHTML}\n`;

/** Insert missing identities after their id attributes, preserving every original source byte. */
export function restoreLayerIds(html: string) {
  const offsets = new Set<number>();
  function visit(parent: Html.ParentNode, inScene: boolean) {
    for (const el of parent.childNodes) {
      if (!('tagName' in el)) continue;
      const attrs = new Map(el.attrs.map(({ name, value }) => [name, value]));
      const id = el.sourceCodeLocation?.attrs?.id;
      if (inScene && id && !attrs.has('data-layer-id')) offsets.add(id.endOffset);
      visit(el, inScene || !!attrs.get('class')?.split(/\s+/).includes('scene'));
    }
  }
  visit(parse(html, { sourceCodeLocationInfo: true }), false);
  for (const at of [...offsets].sort((a, b) => b - a))
    html = `${html.slice(0, at)} data-layer-id="${crypto.randomUUID()}"${html.slice(at)}`;
  return html;
}
