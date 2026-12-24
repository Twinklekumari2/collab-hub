import * as Y from 'yjs';

const BLOCK_NODE_NAMES = new Set([
  'paragraph',
  'heading',
  'blockquote',
  'codeBlock',
  'listItem',
  'taskItem',
  'horizontalRule',
  'tableRow',
]);

function extractFromNode(node: unknown, parts: string[]): void {
  if (node instanceof Y.XmlText) {
    const delta = node.toDelta() as Array<{ insert?: unknown }>;
    for (const op of delta) {
      if (typeof op.insert === 'string') {
        parts.push(op.insert);
      }
    }
    return;
  }

  if (node instanceof Y.XmlElement || node instanceof Y.XmlFragment) {
    const isBlock = node instanceof Y.XmlElement && BLOCK_NODE_NAMES.has(node.nodeName);
    if (isBlock && parts.length > 0 && !parts[parts.length - 1].endsWith('\n')) {
      parts.push('\n');
    }

    if (node instanceof Y.XmlElement && node.nodeName === 'hardBreak') {
      parts.push('\n');
      return;
    }

    node.forEach((child) => extractFromNode(child, parts));

    if (isBlock && parts.length > 0 && !parts[parts.length - 1].endsWith('\n')) {
      parts.push('\n');
    }
  }
}

/**
 * Extracts readable plain text from the Yjs XmlFragment managed by Tiptap.
 * Preserves line breaks between block elements for search and RAG indexing.
 */
export function extractPlainTextFromYDoc(doc: Y.Doc, field = 'default'): string {
  const fragment = doc.getXmlFragment(field);
  const parts: string[] = [];
  extractFromNode(fragment, parts);

  return parts
    .join('')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
