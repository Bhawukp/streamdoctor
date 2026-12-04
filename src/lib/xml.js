// Minimal, dependency-free XML parser. MPDs and PlayReady headers are small and
// well-formed, and a DOM-free parser runs the same in browsers, workers and Node tests.

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

export function decodeEntities(str) {
  return str.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, ent) => {
    if (ent[0] === "#") {
      const code = ent[1] === "x" || ent[1] === "X" ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return ENTITIES[ent] ?? match;
  });
}

export class XmlError extends Error {}

/**
 * @typedef {{ name: string, attrs: Record<string,string>, children: XmlElement[], text: string }} XmlElement
 * @returns {XmlElement}
 */
export function parseXml(input) {
  const src = input.replace(/^\uFEFF/, "");
  const root = { name: "#document", attrs: {}, children: [], text: "" };
  const stack = [root];
  let i = 0;

  while (i < src.length) {
    const lt = src.indexOf("<", i);
    if (lt === -1) {
      appendText(stack, src.slice(i));
      break;
    }
    if (lt > i) appendText(stack, src.slice(i, lt));

    if (src.startsWith("<!--", lt)) {
      const end = src.indexOf("-->", lt + 4);
      if (end === -1) throw new XmlError("Unterminated comment");
      i = end + 3;
    } else if (src.startsWith("<![CDATA[", lt)) {
      const end = src.indexOf("]]>", lt + 9);
      if (end === -1) throw new XmlError("Unterminated CDATA section");
      stack[stack.length - 1].text += src.slice(lt + 9, end);
      i = end + 3;
    } else if (src.startsWith("<?", lt)) {
      const end = src.indexOf("?>", lt + 2);
      if (end === -1) throw new XmlError("Unterminated processing instruction");
      i = end + 2;
    } else if (src.startsWith("<!", lt)) {
      const end = src.indexOf(">", lt + 2);
      if (end === -1) throw new XmlError("Unterminated declaration");
      i = end + 1;
    } else if (src[lt + 1] === "/") {
      const end = src.indexOf(">", lt + 2);
      if (end === -1) throw new XmlError("Unterminated closing tag");
      const name = src.slice(lt + 2, end).trim();
      const open = stack.pop();
      if (!open || open === root || open.name !== name) {
        throw new XmlError(`Mismatched closing tag </${name}>`);
      }
      i = end + 1;
    } else {
      const { element, end, selfClosing } = readOpenTag(src, lt);
      stack[stack.length - 1].children.push(element);
      if (!selfClosing) stack.push(element);
      i = end;
    }
  }

  if (stack.length !== 1) throw new XmlError(`Unclosed tag <${stack[stack.length - 1].name}>`);
  const top = root.children[0];
  if (!top) throw new XmlError("Document has no root element");
  return top;
}

function appendText(stack, raw) {
  const node = stack[stack.length - 1];
  if (node.name !== "#document") node.text += decodeEntities(raw);
}

function readOpenTag(src, start) {
  let i = start + 1;
  const nameMatch = /^[^\s/>]+/.exec(src.slice(i, i + 256));
  if (!nameMatch) throw new XmlError(`Invalid tag at offset ${start}`);
  const element = { name: nameMatch[0], attrs: {}, children: [], text: "" };
  i += nameMatch[0].length;

  const attrRe = /\s*([^\s=/>]+)\s*=\s*("([^"]*)"|'([^']*)')/y;
  for (;;) {
    while (/\s/.test(src[i] ?? "")) i++;
    if (src[i] === ">") return { element, end: i + 1, selfClosing: false };
    if (src[i] === "/" && src[i + 1] === ">") return { element, end: i + 2, selfClosing: true };
    if (i >= src.length) throw new XmlError(`Unterminated tag <${element.name}>`);
    attrRe.lastIndex = i;
    const m = attrRe.exec(src);
    if (!m) throw new XmlError(`Malformed attribute in <${element.name}>`);
    element.attrs[m[1]] = decodeEntities(m[3] ?? m[4] ?? "");
    i = attrRe.lastIndex;
  }
}

export const localName = (name) => name.slice(name.indexOf(":") + 1);

export const childrenNamed = (el, name) => (el?.children ?? []).filter((c) => localName(c.name) === name);

export const childNamed = (el, name) => (el?.children ?? []).find((c) => localName(c.name) === name);

/** Attribute lookup ignoring namespace prefixes (e.g. `cenc:default_KID`). */
export function attrLocal(el, name) {
  if (!el) return undefined;
  if (name in el.attrs) return el.attrs[name];
  for (const [key, value] of Object.entries(el.attrs)) {
    if (localName(key) === name) return value;
  }
  return undefined;
}
