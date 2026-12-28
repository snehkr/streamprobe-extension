/**
 * Zero-dependency, namespace-aware XML parser that works identically in
 * Chrome MV3 Service Workers (no DOMParser) and browser UI contexts.
 */
export interface XmlNode {
  tag: string; // full tag name e.g. 'cenc:pssh'
  localName: string; // e.g. 'pssh'
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

export function decodeXmlEntities(str: string): string {
  return str
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&amp;/g, '&');
}

function parseAttributes(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const regex = /([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(raw)) !== null) {
    attrs[match[1]] = decodeXmlEntities(match[2] ?? match[3] ?? '');
  }
  return attrs;
}

export function parseXml(xml: string): XmlNode | null {
  const root: XmlNode = { tag: '#root', localName: '#root', attrs: {}, children: [], text: '' };
  const stack: XmlNode[] = [root];

  // Tokenize comments, CDATA, processing instructions, tags, and text
  const tokenRegex =
    /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<\/([a-zA-Z_:][\w:.-]*)\s*>|<([a-zA-Z_:][\w:.-]*)([\s\S]*?)(\/?)>/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(xml)) !== null) {
    const textChunk = xml.slice(lastIndex, match.index);
    if (textChunk.length > 0) {
      const cleaned = decodeXmlEntities(textChunk).trim();
      if (cleaned) {
        const current = stack[stack.length - 1];
        current.text = current.text ? `${current.text} ${cleaned}` : cleaned;
      }
    }

    lastIndex = tokenRegex.lastIndex;

    if (match[1] !== undefined) {
      // CDATA
      const current = stack[stack.length - 1];
      const cdata = match[1].trim();
      if (cdata) current.text = current.text ? `${current.text} ${cdata}` : cdata;
    } else if (match[2]) {
      // Closing tag
      const closeTag = match[2];
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tag === closeTag) {
          stack.length = i;
          break;
        }
      }
    } else if (match[3]) {
      // Opening or self-closing tag
      const tag = match[3];
      const localName = tag.includes(':') ? tag.split(':').pop()! : tag;
      const attrs = parseAttributes(match[4] || '');
      const selfClosing = match[5] === '/';
      const node: XmlNode = { tag, localName, attrs, children: [], text: '' };
      stack[stack.length - 1].children.push(node);
      if (!selfClosing) {
        stack.push(node);
      }
    }
  }

  return root.children[0] ?? null;
}

export function getChild(node: XmlNode | undefined | null, localOrFullName: string): XmlNode | undefined {
  if (!node) return undefined;
  const target = localOrFullName.toLowerCase();
  return node.children.find(
    (c) => c.tag.toLowerCase() === target || c.localName.toLowerCase() === target
  );
}

export function getChildren(node: XmlNode | undefined | null, localOrFullName: string): XmlNode[] {
  if (!node) return [];
  const target = localOrFullName.toLowerCase();
  return node.children.filter(
    (c) => c.tag.toLowerCase() === target || c.localName.toLowerCase() === target
  );
}

export function getAttr(node: XmlNode | undefined | null, name: string): string | undefined {
  if (!node) return undefined;
  if (name in node.attrs) return node.attrs[name];
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(node.attrs)) {
    const local = k.includes(':') ? k.split(':').pop()! : k;
    if (k.toLowerCase() === lower || local.toLowerCase() === lower) return v;
  }
  return undefined;
}

export function findDescendants(node: XmlNode | undefined | null, localOrFullName: string): XmlNode[] {
  const results: XmlNode[] = [];
  if (!node) return results;
  const target = localOrFullName.toLowerCase();
  const walk = (n: XmlNode) => {
    for (const c of n.children) {
      if (c.tag.toLowerCase() === target || c.localName.toLowerCase() === target) {
        results.push(c);
      }
      walk(c);
    }
  };
  walk(node);
  return results;
}

export function prettyPrintXml(xml: string): string {
  try {
    const formatted = xml
      .trim()
      .replace(/>\s*</g, '><')
      .replace(/(<[^/!?][^>]*[^/]>)(<)/g, '$1\n$2')
      .replace(/(<\/[^>]+>)(<)/g, '$1\n$2')
      .replace(/(<[^>]+\/>)(<)/g, '$1\n$2');
    const lines = formatted.split('\n');
    let indent = 0;
    return lines
      .map((line) => {
        const trimmed = line.trim();
        if (trimmed.startsWith('</')) indent = Math.max(0, indent - 1);
        const out = '  '.repeat(indent) + trimmed;
        if (
          trimmed.startsWith('<') &&
          !trimmed.startsWith('</') &&
          !trimmed.startsWith('<?') &&
          !trimmed.startsWith('<!') &&
          !trimmed.endsWith('/>') &&
          !trimmed.includes('</')
        ) {
          indent++;
        }
        return out;
      })
      .join('\n');
  } catch {
    return xml;
  }
}
