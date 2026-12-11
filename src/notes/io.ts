/**
 * Exportar/importar notas (SPEC §10b): .md (con opción de enlaces compatibles),
 * .docx (biblioteca `docx`, MIT), .pdf vía impresión; importar .docx
 * (mammoth → HTML saneado → turndown) y .pdf (pdfjs, títulos por tamaño de fuente).
 */
import { imageSize } from './imgsize';
import { IMG_EXT, parseEmbed } from '../md/embed';
import type MarkdownItType from 'markdown-it';
import { sanitize } from '../md/render';
import { replaceNotAfter } from '../lib/nolookbehind';
import { pdfText } from '../io/extract';
import { assertNotNexus } from '../lib/guard';

type Tok = ReturnType<InstanceType<typeof MarkdownItType>['parse']>[number];

const COLORS: Record<string, string> = { azul: '0A6FD8', verde: '1F8A3C', indigo: '4B48C7', naranja: 'B35C00', rosa: 'C8204A', rojo: 'C62D23', morado: '8E3DB8', turquesa: '00738A', menta: '007D78', amarillo: '8A6D00' };

/** [[Nota]] → [Nota](Nota.md); colores → HTML o texto plano. */
const SIZE_EM: Record<string, number> = { pequeno: 0.85, grande: 1.25, muygrande: 1.6 };

const encLink = (s: string) => encodeURI(s).replace(/\(/g, '%28').replace(/\)/g, '%29');

export function compatibleMarkdown(md: string, opts: { links: boolean; colors: 'keep' | 'html' | 'plain' }): string {
  assertNotNexus(md);
  // los bloques ```mermaid pasan intactos (`A[[Subrutina]]` no es un enlace)
  return md.split(/(^```mermaid[^\n]*\n[\s\S]*?^```[ \t]*$)/m).map((part, i) => (i % 2 ? part : compatiblePart(part, opts))).join('');
}

function compatiblePart(md: string, opts: { links: boolean; colors: 'keep' | 'html' | 'plain' }): string {
  let out = md;
  if (opts.links) out = replaceNotAfter(out, /\[\[([^\]|#]+)(?:#([^\]|]+))?(?:\|([^\]]+))?\]\]/g, /!/, ([, t, h, a]) => `[${a ?? (h ? `${t}#${h}` : t)}](${encLink(t!.trim())}.md${h ? `#${encLink(h.trim())}` : ''})`).replace(/!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g, (_, f: string) => `![](${encLink(f.trim())})`);
  // colores, tamaños (Prompt 17), ++subrayado++ y alineación ` {.centro}` para editores que no los conocen
  const U = /\+\+(\S[^+\n]*?)\+\+/gu, NOT_U = /[\p{L}\p{N}_+]/u;
  if (opts.colors === 'html') {
    out = out.replace(/\[([^\]\n]+)\]\{((?:\.[a-z]+\s*)+)\}/g, (_, t: string, cs: string) => `<span style="${cs.split(/\s+/).filter(Boolean).map((c) => c.slice(1)).map((c) => (SIZE_EM[c] ? `font-size:${SIZE_EM[c]}em` : `color:#${COLORS[c] ?? '000000'}`)).join(';')}">${t.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</span>`);
    out = replaceNotAfter(out, U, NOT_U, (m) => `<u>${m[1]}</u>`);
  }
  if (opts.colors === 'plain') {
    out = replaceNotAfter(out.replace(/\[([^\]\n]+)\]\{(?:\.[a-z]+\s*)+\}/g, '$1'), U, NOT_U, (m) => m[1]!)
      .replace(/[ \t]*\{\.(centro|der|justificado)\}[ \t]*$/gm, '');
  }
  return out;
}

/** Formatos que Word incrusta de forma fiable; los demás (HEIC, WebP, AVIF, SVG) se convierten solo al exportar. */
const DOCX_IMG: Record<string, 'jpg' | 'png' | 'gif' | 'bmp'> = { jpg: 'jpg', jpeg: 'jpg', png: 'png', gif: 'gif', bmp: 'bmp' };
interface DocxOpts {
  /** Convierte a JPEG/PNG lo que Word no incrusta (necesita el navegador: canvas). */
  convert?: (bytes: Uint8Array, name: string) => Promise<{ data: Uint8Array; type: 'jpg' | 'png' } | null>;
  /** Se llena con los nombres de las imágenes convertidas (para el informe de exportación). */
  converted?: string[];
}

export async function markdownToDocx(md: string, title: string, loadImage: (name: string) => Promise<Uint8Array | null>, opts: DocxOpts = {}): Promise<Blob> {
  assertNotNexus(md);
  const d = await import('docx');
  const MarkdownIt = (await import('markdown-it')).default;
  const tokens = new MarkdownIt({ html: false, linkify: true }).parse(md.replace(/^---\n[\s\S]*?\n---\n/, ''), {});
  type Run = InstanceType<typeof d.TextRun> | InstanceType<typeof d.ImageRun> | InstanceType<typeof d.ExternalHyperlink>;
  const children: (InstanceType<typeof d.Paragraph> | InstanceType<typeof d.Table>)[] = [];

  let centered = false; // el párrafo lleva una imagen `|centro`
  let align: 'centro' | 'der' | 'justificado' | null = null; // marca ` {.centro}` del párrafo
  /** `![[foto.jpg|300|izq|alt …]]`: el original, con su proporción real y el tamaño y lugar de la nota (A2). */
  async function image(inner: string): Promise<Run | null> {
    const e = parseEmbed(inner);
    if (!IMG_EXT.test(e.name)) return null;
    let data = await loadImage(e.name);
    if (!data) return null;
    let type = DOCX_IMG[e.name.split('.').pop()!.toLowerCase()];
    if (!type) {
      const c = await opts.convert?.(data, e.name);
      if (!c) return null;
      ({ data, type } = c);
      opts.converted?.push(e.name);
    }
    const dims = imageSize(data);
    const MAX = 600; // ancho útil de la página en px (A4/carta con márgenes de Word)
    const w = Math.round(e.w ? (e.w.unit === '%' ? (MAX * e.w.v) / 100 : Math.min(MAX, e.w.v)) : Math.min(420, dims?.w ?? 420));
    const h = Math.round(dims ? (w * dims.h) / dims.w : (w * 2) / 3);
    if (e.align === 'centro') centered = true;
    const floating = e.align === 'izq' || e.align === 'der' ? {
      horizontalPosition: { relative: d.HorizontalPositionRelativeFrom.MARGIN, align: e.align === 'izq' ? d.HorizontalPositionAlign.LEFT : d.HorizontalPositionAlign.RIGHT },
      verticalPosition: { relative: d.VerticalPositionRelativeFrom.PARAGRAPH, align: d.VerticalPositionAlign.TOP },
      wrap: { type: d.TextWrappingType.SQUARE, side: e.align === 'izq' ? d.TextWrappingSide.RIGHT : d.TextWrappingSide.LEFT },
      margins: { left: 114300, right: 114300, top: 57150, bottom: 57150 },
    } : undefined;
    return new d.ImageRun({ data, type, transformation: { width: w, height: h }, ...(floating ? { floating } : {}), ...(e.alt ? { altText: { name: e.name, description: e.alt, title: e.alt } } : {}) });
  }

  async function runs(inline: Tok): Promise<Run[]> {
    centered = false;
    align = null;
    const out: Run[] = [];
    let bold = false, italic = false, strike = false, link: string | null = null;
    const text = (s: string) => {
      // ==resaltado==, [texto]{.color}, [[wikilink]]
      // (Prompt 17: ++subrayado++, [texto]{.color .tamaño} y la marca final de alineación)
      const al = /[ \t]*\{\.(centro|der|justificado)\}[ \t]*$/.exec(s);
      if (al) (align = al[1] as typeof align), (s = s.slice(0, al.index));
      const parts = s.split(/(==[^=]+==|\+\+\S[^+\n]*?\+\+|\[[^\]\n]+\]\{(?:\.[a-z]+\s*)+\}|\[\[[^\]]+\]\])/g).filter(Boolean);
      for (const p of parts) {
        let m: RegExpExecArray | null;
        const base = { bold, italics: italic, strike };
        if ((m = /^==([^=]+)==$/.exec(p))) out.push(new d.TextRun({ ...base, text: m[1]!, highlight: 'yellow' }));
        else if ((m = /^\+\+(\S[^+\n]*?)\+\+$/.exec(p))) out.push(new d.TextRun({ ...base, text: m[1]!, underline: {} }));
        else if ((m = /^\[([^\]]+)\]\{((?:\.[a-z]+\s*)+)\}$/.exec(p))) {
          const cs = m[2]!.split(/\s+/).filter(Boolean).map((c) => c.slice(1));
          const col = cs.find((c) => COLORS[c]);
          const size = cs.map((c) => ({ pequeno: 19, grande: 28, muygrande: 36 })[c]).find(Boolean); // medios puntos (normal 22)
          out.push(new d.TextRun({ ...base, text: m[1]!, ...(col ? { color: COLORS[col] } : {}), ...(size ? { size } : {}) }));
        }
        else if ((m = /^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/.exec(p))) out.push(new d.TextRun({ ...base, text: m[2] ?? m[1]!, underline: {} }));
        else if (link) out.push(new d.ExternalHyperlink({ link, children: [new d.TextRun({ ...base, text: p, style: 'Hyperlink' })] }));
        else out.push(new d.TextRun({ ...base, text: p }));
      }
    };
    for (const c of inline.children ?? []) {
      if (c.type === 'text') {
        // embeds en cualquier parte del párrafo (p. ej. `![[foto|240|izq]] Texto…`)
        for (const part of c.content.split(/(!\[\[[^\]\n]+\]\])/)) {
          if (!part) continue;
          const m = /^!\[\[([^\]\n]+)\]\]$/.exec(part);
          const run = m ? await image(m[1]!) : null;
          if (run) out.push(run);
          else text(part);
        }
      } else if (c.type === 'strong_open') bold = true;
      else if (c.type === 'strong_close') bold = false;
      else if (c.type === 'em_open') italic = true;
      else if (c.type === 'em_close') italic = false;
      else if (c.type === 's_open') strike = true;
      else if (c.type === 's_close') strike = false;
      else if (c.type === 'link_open') link = String(c.attrGet('href') ?? '');
      else if (c.type === 'link_close') link = null;
      else if (c.type === 'code_inline') out.push(new d.TextRun({ text: c.content, font: 'Menlo' }));
      else if (c.type === 'softbreak' || c.type === 'hardbreak') out.push(new d.TextRun({ text: '', break: 1 }));
    }
    return out;
  }

  const list: { ordered: boolean }[] = [];
  let quote = 0;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (t.type === 'heading_open') {
      const lvl = Number(t.tag.slice(1));
      const H = [d.HeadingLevel.HEADING_1, d.HeadingLevel.HEADING_2, d.HeadingLevel.HEADING_3, d.HeadingLevel.HEADING_4, d.HeadingLevel.HEADING_5, d.HeadingLevel.HEADING_6];
      const hr = await runs(tokens[i + 1]!);
      children.push(new d.Paragraph({ heading: H[lvl - 1], children: hr, ...(align ? { alignment: align === 'centro' ? d.AlignmentType.CENTER : align === 'der' ? d.AlignmentType.RIGHT : d.AlignmentType.JUSTIFIED } : {}) }));
      i += 2;
    } else if (t.type === 'bullet_list_open' || t.type === 'ordered_list_open') list.push({ ordered: t.type === 'ordered_list_open' });
    else if (t.type === 'bullet_list_close' || t.type === 'ordered_list_close') list.pop();
    else if (t.type === 'blockquote_open') quote++;
    else if (t.type === 'blockquote_close') quote--;
    else if (t.type === 'paragraph_open') {
      const inline = tokens[i + 1]!;
      let r = await runs(inline);
      const task = /^\[([ xX])\]\s/.exec(inline.content);
      if (task) {
        inline.children![0]!.content = inline.children![0]!.content.replace(/^\[[ xX]\]\s/, '');
        r = [new d.TextRun({ text: task[1] === ' ' ? '☐ ' : '☑ ' }), ...(await runs(inline))];
      }
      const callout = quote && /^\[!(\w+)\][+-]?\s*/.exec(inline.content);
      if (callout) {
        inline.children![0]!.content = inline.children![0]!.content.replace(/^\[!\w+\][+-]?\s*/, '');
        r = [new d.TextRun({ text: `${callout[1]!.toUpperCase()}: `, bold: true }), ...(await runs(inline))];
      }
      const lvl = list.length - 1;
      children.push(new d.Paragraph({
        children: r,
        ...(align ? { alignment: align === 'centro' ? d.AlignmentType.CENTER : align === 'der' ? d.AlignmentType.RIGHT : d.AlignmentType.JUSTIFIED } : centered ? { alignment: d.AlignmentType.CENTER } : {}),
        ...(list.length ? (list[lvl]!.ordered ? { numbering: { reference: 'num', level: lvl } } : { bullet: { level: lvl } }) : {}),
        ...(quote ? { border: { left: { style: d.BorderStyle.SINGLE, size: 12, color: '888888', space: 8 }, top: callout ? { style: d.BorderStyle.SINGLE, size: 4, color: '888888', space: 4 } : undefined, bottom: callout ? { style: d.BorderStyle.SINGLE, size: 4, color: '888888', space: 4 } : undefined, right: callout ? { style: d.BorderStyle.SINGLE, size: 4, color: '888888', space: 4 } : undefined }, indent: { left: 240 } } : {}),
      }));
      i += 2;
    } else if (t.type === 'fence' || t.type === 'code_block') {
      children.push(new d.Paragraph({ children: t.content.split('\n').map((l, k) => new d.TextRun({ text: l, font: 'Menlo', break: k ? 1 : 0 })) }));
    } else if (t.type === 'table_open') {
      const rows: InstanceType<typeof d.TableRow>[] = [];
      let cells: InstanceType<typeof d.TableCell>[] = [];
      let header = false;
      for (i++; i < tokens.length && tokens[i]!.type !== 'table_close'; i++) {
        const x = tokens[i]!;
        if (x.type === 'thead_open') header = true;
        if (x.type === 'tbody_open') header = false;
        if (x.type === 'tr_open') cells = [];
        if (x.type === 'th_open' || x.type === 'td_open') {
          const r = await runs(tokens[i + 1]!);
          cells.push(new d.TableCell({ children: [new d.Paragraph({ children: header ? r.map((y) => y) : r })] }));
        }
        if (x.type === 'tr_close') rows.push(new d.TableRow({ children: cells, tableHeader: header }));
      }
      children.push(new d.Table({ rows, width: { size: 100, type: d.WidthType.PERCENTAGE } }));
    } else if (t.type === 'hr') children.push(new d.Paragraph({ thematicBreak: true, children: [] }));
  }
  const doc = new d.Document({
    title,
    creator: 'Engrama',
    numbering: { config: [{ reference: 'num', levels: [0, 1, 2, 3].map((level) => ({ level, format: d.LevelFormat.DECIMAL, text: `%${level + 1}.`, alignment: d.AlignmentType.START, style: { paragraph: { indent: { left: 720 * (level + 1), hanging: 360 } } } })) }] },
    sections: [{ children }],
  });
  return d.Packer.toBlob(doc);
}

const WINANSI_MAP: Record<string, string> = {
  '→': '->', '←': '<-', '↔': '<->', '⇒': '=>', '⇐': '<=',
  '≤': '<=', '≥': '>=', '≠': '!=', '≈': '~=', '±': '+/-',
  '•': '-', '◦': '-', '▪': '-',
  '“': '"', '”': '"', '„': '"', '‘': "'", '’': "'", '‚': "'",
  '—': '--', '–': '-', '…': '...',
  '☐': '[ ]', '☑': '[x]', '✓': '[x]', '✔': '[x]', '✗': '[x]', '✘': '[x]',
};

/** Sustituye caracteres fuera de WinAnsi para que pdf-lib no lance al medir o dibujar texto. */
function winAnsi(s: string): string {
  const norm = s.normalize('NFC').replace(/\r/g, '').replace(/\t/g, '  ').replace(/[\u200B-\u200D\uFE0E\uFE0F]/g, '');
  let out = '';
  for (const ch of norm) {
    const mapped = WINANSI_MAP[ch];
    if (mapped !== undefined) { out += mapped; continue; }
    const cp = ch.codePointAt(0)!;
    out += cp === 0x0a || (cp >= 0x20 && cp <= 0x7e) || (cp >= 0xa0 && cp <= 0xff) || cp === 0x20ac ? ch : '?';
  }
  return out;
}

export async function markdownToPdf(
  md: string,
  title: string,
  loadImage: (name: string) => Promise<Uint8Array | null>,
  opts: DocxOpts = {},
): Promise<Blob> {
  assertNotNexus(md);
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const MarkdownIt = (await import('markdown-it')).default;
  const tokens = new MarkdownIt({ html: false, linkify: true }).parse(md.replace(/^---\n[\s\S]*?\n---\n/, ''), {});

  const pdf = await PDFDocument.create();
  if (title.trim()) pdf.setTitle(winAnsi(title.trim()));
  pdf.setCreator('Engrama');
  const fReg = await pdf.embedFont(StandardFonts.Helvetica);
  const fBold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const fItal = await pdf.embedFont(StandardFonts.HelveticaOblique);
  const fMono = await pdf.embedFont(StandardFonts.Courier);

  const W = 595.28, H = 841.89, M = 50, USABLE = W - 2 * M;
  let page = pdf.addPage([W, H]);
  let y = H - M;
  const newPage = () => { page = pdf.addPage([W, H]); y = H - M; };
  const ensureSpace = (need: number) => { if (y - need < M) newPage(); };

  type RGB = ReturnType<typeof rgb>;
  type PDFFont = typeof fReg;
  type Align = 'centro' | 'der' | 'justificado' | null;
  interface Span { text: string; font: PDFFont; color: RGB; size?: number; highlight?: boolean; underline?: boolean; pre?: boolean }
  interface Piece { text: string; font: PDFFont; color: RGB; size: number; w: number; highlight?: boolean; underline?: boolean }

  const BLACK = rgb(0.1, 0.11, 0.13);
  const MUTED = rgb(0.45, 0.48, 0.52);
  const hexRgb = (h: string) => rgb(parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255);
  const pickFont = (bold: boolean, italic: boolean, mono = false) => (mono ? fMono : bold ? fBold : italic ? fItal : fReg);

  function wrapSpans(spans: Span[], maxW: number, baseSize: number): Piece[][] {
    const lines: Piece[][] = [];
    let cur: Piece[] = [], curW = 0;
    const flush = () => {
      while (cur.length && !cur[cur.length - 1]!.text.trim()) curW -= cur.pop()!.w;
      lines.push(cur);
      cur = [];
      curW = 0;
    };
    for (const sp of spans) {
      const sz = sp.size ?? baseSize;
      const segs = winAnsi(sp.text).split('\n');
      for (let si = 0; si < segs.length; si++) {
        if (si > 0) flush();
        for (const tok of segs[si]!.split(/( +)/).filter(Boolean)) {
          if (!tok.trim() && cur.length === 0 && !sp.pre) continue; // en bloques de código se conserva la sangría
          const w = sp.font.widthOfTextAtSize(tok, sz);
          if (cur.length > 0 && curW + w > maxW && tok.trim()) flush();
          if (w > maxW && tok.trim()) {
            for (const ch of tok) {
              const cw = sp.font.widthOfTextAtSize(ch, sz);
              if (cur.length > 0 && curW + cw > maxW) flush();
              cur.push({ text: ch, font: sp.font, color: sp.color, size: sz, w: cw, highlight: sp.highlight, underline: sp.underline });
              curW += cw;
            }
          } else {
            if (!tok.trim() && cur.length === 0 && !sp.pre) continue;
            cur.push({ text: tok, font: sp.font, color: sp.color, size: sz, w, highlight: sp.highlight, underline: sp.underline });
            curW += w;
          }
        }
      }
    }
    if (cur.length > 0 || lines.length === 0) flush();
    return lines;
  }

  function drawLine(line: Piece[], x: number, maxW: number, lh: number, baseSize: number, align: Align, lastLine: boolean, quoteDepth: number) {
    ensureSpace(lh);
    for (let q = 0; q < quoteDepth; q++) {
      page.drawRectangle({ x: M + q * 14 + 3, y: y - lh + 2, width: 2, height: lh, color: rgb(0.6, 0.64, 0.7) });
    }
    const tw = line.reduce((a, p) => a + p.w, 0);
    const spaces = align === 'justificado' && !lastLine ? line.filter((p) => !p.text.trim()).length : 0;
    const extraSpace = spaces > 0 && maxW > tw ? (maxW - tw) / spaces : 0;
    let cx = align === 'centro' ? x + Math.max(0, (maxW - tw) / 2) : align === 'der' ? x + Math.max(0, maxW - tw) : x;
    const ty = y - baseSize * 0.88;
    for (const p of line) {
      const pw = !p.text.trim() && extraSpace ? p.w + extraSpace : p.w;
      if (p.highlight && p.text.trim()) {
        page.drawRectangle({ x: cx, y: ty - 2, width: pw, height: p.size + 2, color: rgb(1, 0.96, 0.62) });
      }
      if (p.text.trim()) {
        page.drawText(p.text, { x: cx, y: ty, size: p.size, font: p.font, color: p.color });
      }
      if (p.underline && p.text.trim()) {
        page.drawLine({ start: { x: cx, y: ty - 1.5 }, end: { x: cx + pw, y: ty - 1.5 }, thickness: 0.6, color: p.color });
      }
      cx += pw;
    }
    y -= lh;
  }

  function drawLines(spans: Span[], optsDraw: { x: number; maxW: number; size: number; lh: number; align?: Align; quoteDepth?: number; prefix?: string }) {
    const lines = wrapSpans(spans, optsDraw.maxW, optsDraw.size);
    lines.forEach((line, idx) => {
      if (idx === 0 && optsDraw.prefix) {
        ensureSpace(optsDraw.lh);
        page.drawText(winAnsi(optsDraw.prefix), { x: optsDraw.x - 14, y: y - optsDraw.size * 0.88, size: optsDraw.size, font: fBold, color: BLACK });
      }
      drawLine(line, optsDraw.x, optsDraw.maxW, optsDraw.lh, optsDraw.size, optsDraw.align ?? null, idx === lines.length - 1, optsDraw.quoteDepth ?? 0);
    });
  }

  async function drawImageEmbed(inner: string, xBase: number, maxW: number, forceCenter: boolean): Promise<boolean> {
    const e = parseEmbed(inner);
    if (!IMG_EXT.test(e.name)) return false;
    let data = await loadImage(e.name);
    if (!data) return false;
    const ext = e.name.split('.').pop()?.toLowerCase() ?? '';
    let type: 'jpg' | 'png' | undefined = ext === 'jpg' || ext === 'jpeg' ? 'jpg' : ext === 'png' ? 'png' : undefined;
    if (!type) {
      const c = await opts.convert?.(data, e.name);
      if (!c) return false;
      ({ data, type } = c);
      opts.converted?.push(e.name);
    }
    let img;
    try {
      img = type === 'png' ? await pdf.embedPng(data) : await pdf.embedJpg(data);
    } catch {
      return false;
    }
    const dims = imageSize(data) ?? { w: img.width, h: img.height };
    let w = e.w ? (e.w.unit === '%' ? (maxW * e.w.v) / 100 : Math.min(maxW, e.w.v)) : Math.min(maxW, dims.w);
    let h = (w * dims.h) / dims.w;
    const maxH = H - 2 * M;
    if (h > maxH) { w = (w * maxH) / h; h = maxH; }
    ensureSpace(h + 6);
    const ix = e.align === 'centro' || forceCenter ? xBase + (maxW - w) / 2 : e.align === 'der' ? xBase + maxW - w : xBase;
    page.drawImage(img, { x: ix, y: y - h, width: w, height: h });
    y -= h + 8;
    return true;
  }

  function parseTextParts(s: string, state: { bold: boolean; italic: boolean; link: boolean; baseSize: number }, alignOut: { align: Align }): Span[] {
    const al = /[ \t]*\{\.(centro|der|justificado)\}[ \t]*$/.exec(s);
    if (al) { alignOut.align = al[1] as Align; s = s.slice(0, al.index); }
    const out: Span[] = [];
    const parts = s.split(/(==[^=]+==|\+\+\S[^+\n]*?\+\+|\[[^\]\n]+\]\{(?:\.[a-z]+\s*)+\}|\[\[[^\]]+\]\])/g).filter(Boolean);
    for (const p of parts) {
      let m: RegExpExecArray | null;
      const font = pickFont(state.bold, state.italic);
      const col = state.link ? rgb(0.04, 0.44, 0.85) : BLACK;
      if ((m = /^==([^=]+)==$/.exec(p))) out.push({ text: m[1]!, font, color: col, highlight: true });
      else if ((m = /^\+\+(\S[^+\n]*?)\+\+$/.exec(p))) out.push({ text: m[1]!, font, color: col, underline: true });
      else if ((m = /^\[([^\]]+)\]\{((?:\.[a-z]+\s*)+)\}$/.exec(p))) {
        const cs = m[2]!.split(/\s+/).filter(Boolean).map((c) => c.slice(1));
        const cName = cs.find((c) => COLORS[c]);
        const szScale = cs.map((c) => SIZE_EM[c]).find(Boolean);
        out.push({ text: m[1]!, font, color: cName ? hexRgb(COLORS[cName]!) : col, ...(szScale ? { size: Math.round(state.baseSize * szScale * 10) / 10 } : {}) });
      } else if ((m = /^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/.exec(p))) {
        out.push({ text: m[2] ?? m[1]!, font, color: rgb(0.04, 0.44, 0.85), underline: true });
      } else {
        out.push({ text: p, font, color: col, underline: state.link });
      }
    }
    return out;
  }

  function inlineToPlain(inline: Tok): string {
    const state = { bold: false, italic: false, link: false, baseSize: 11 };
    const alignOut: { align: Align } = { align: null };
    return (inline.children ?? []).map((c) => (c.type === 'text' ? parseTextParts(c.content, state, alignOut).map((s) => s.text).join('') : c.type === 'code_inline' ? c.content : c.type === 'softbreak' || c.type === 'hardbreak' ? ' ' : '')).join('');
  }

  async function renderInlineBlock(inline: Tok, cfg: { x: number; maxW: number; size: number; lh: number; bold?: boolean; quoteDepth?: number; prefix?: string; spaceAfter?: number; forceAlign?: Align }) {
    const state = { bold: !!cfg.bold, italic: false, link: false, baseSize: cfg.size };
    const alignOut: { align: Align } = { align: cfg.forceAlign ?? null };
    let buf: Span[] = [];
    let prefixPending = cfg.prefix;
    const flushText = () => {
      if (!buf.length) return;
      drawLines(buf, { x: cfg.x, maxW: cfg.maxW, size: cfg.size, lh: cfg.lh, align: alignOut.align, quoteDepth: cfg.quoteDepth, prefix: prefixPending });
      buf = [];
      prefixPending = undefined;
    };

    for (const c of inline.children ?? []) {
      if (c.type === 'text') {
        for (const part of c.content.split(/(!\[\[[^\]\n]+\]\])/)) {
          if (!part) continue;
          const m = /^!\[\[([^\]\n]+)\]\]$/.exec(part);
          if (m) {
            flushText();
            if (!(await drawImageEmbed(m[1]!, cfg.x, cfg.maxW, alignOut.align === 'centro'))) {
              buf.push(...parseTextParts(part, state, alignOut));
            }
          } else {
            buf.push(...parseTextParts(part, state, alignOut));
          }
        }
      } else if (c.type === 'image') {
        const src = String(c.attrGet('src') ?? '');
        flushText();
        if (src && !/^(?:https?:|data:)/i.test(src) && await drawImageEmbed(src, cfg.x, cfg.maxW, alignOut.align === 'centro')) continue;
        const alt = c.content || String(c.attrGet('alt') ?? '') || src;
        if (alt) buf.push({ text: alt, font: pickFont(state.bold, state.italic), color: MUTED });
      } else if (c.type === 'strong_open') state.bold = true;
      else if (c.type === 'strong_close') state.bold = false;
      else if (c.type === 'em_open') state.italic = true;
      else if (c.type === 'em_close') state.italic = false;
      else if (c.type === 'link_open') state.link = true;
      else if (c.type === 'link_close') state.link = false;
      else if (c.type === 'code_inline') buf.push({ text: c.content, font: fMono, color: BLACK, size: Math.max(8, cfg.size - 1) });
      else if (c.type === 'softbreak') buf.push({ text: ' ', font: pickFont(state.bold, state.italic), color: BLACK });
      else if (c.type === 'hardbreak') buf.push({ text: '\n', font: pickFont(state.bold, state.italic), color: BLACK });
    }
    flushText();
    if (cfg.spaceAfter) y -= cfg.spaceAfter;
  }

  function inlineToSpans(inline: Tok, boldDefault = false): Span[] {
    const state = { bold: boldDefault, italic: false, link: false, baseSize: 9.5 };
    const alignOut: { align: Align } = { align: null };
    const out: Span[] = [];
    for (const c of inline.children ?? []) {
      if (c.type === 'text') out.push(...parseTextParts(c.content, state, alignOut));
      else if (c.type === 'strong_open') state.bold = true;
      else if (c.type === 'strong_close') state.bold = false;
      else if (c.type === 'em_open') state.italic = true;
      else if (c.type === 'em_close') state.italic = false;
      else if (c.type === 'link_open') state.link = true;
      else if (c.type === 'link_close') state.link = false;
      else if (c.type === 'code_inline') out.push({ text: c.content, font: fMono, color: BLACK, size: 8.5 });
      else if (c.type === 'softbreak' || c.type === 'hardbreak') out.push({ text: ' ', font: fReg, color: BLACK });
    }
    return out;
  }

  const trimmedTitle = title.trim();
  const firstH1 = tokens[0]?.type === 'heading_open' && tokens[0].tag === 'h1' ? inlineToPlain(tokens[1]!).trim() : '';
  if (trimmedTitle && trimmedTitle.toLowerCase() !== firstH1.toLowerCase()) {
    drawLines([{ text: trimmedTitle, font: fBold, color: BLACK }], { x: M, maxW: USABLE, size: 22, lh: 28 });
    y -= 8;
  }

  const H_SIZE = [22, 18, 15, 13, 11.5, 10.5];
  const list: { ordered: boolean; count: number }[] = [];
  let itemPrefixPending = false;
  let quote = 0;

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (t.type === 'heading_open') {
      const lvl = Math.min(6, Math.max(1, Number(t.tag.slice(1))));
      const sz = H_SIZE[lvl - 1]!;
      if (y < H - M) y -= lvl <= 2 ? 8 : 5;
      await renderInlineBlock(tokens[i + 1]!, { x: M, maxW: USABLE, size: sz, lh: sz * 1.3, bold: true, spaceAfter: 5 });
      i += 2;
    } else if (t.type === 'bullet_list_open' || t.type === 'ordered_list_open') {
      list.push({ ordered: t.type === 'ordered_list_open', count: 0 });
    } else if (t.type === 'bullet_list_close' || t.type === 'ordered_list_close') {
      list.pop();
      if (!list.length) y -= 4;
    } else if (t.type === 'list_item_open') {
      if (list.length) list[list.length - 1]!.count++;
      itemPrefixPending = true;
    } else if (t.type === 'blockquote_open') {
      quote++;
    } else if (t.type === 'blockquote_close') {
      quote = Math.max(0, quote - 1);
      if (!quote) y -= 4;
    } else if (t.type === 'paragraph_open') {
      const inline = tokens[i + 1]!;
      const task = /^\[([ xX])\]\s/.exec(inline.content);
      if (task && inline.children?.[0]?.type === 'text') {
        inline.children[0].content = inline.children[0].content.replace(/^\[[ xX]\]\s/, task[1] === ' ' ? '[ ] ' : '[x] ');
      }
      let calloutPrefix = false;
      const callout = quote && /^\[!(\w+)\][+-]?\s*/.exec(inline.content);
      if (callout && inline.children?.[0]?.type === 'text') {
        inline.children[0].content = inline.children[0].content.replace(/^\[!\w+\][+-]?\s*/, '');
        calloutPrefix = true;
      }
      const qIndent = quote * 14;
      const lIndent = list.length * 14;
      const x = M + qIndent + lIndent;
      const maxW = Math.max(80, USABLE - qIndent - lIndent);
      const top = list[list.length - 1];
      const prefix = itemPrefixPending && top ? (top.ordered ? `${top.count}. ` : '- ') : undefined;
      itemPrefixPending = false;
      if (calloutPrefix && callout) {
        inline.children!.unshift({ type: 'strong_open', tag: 'strong', nesting: 1 } as Tok, { type: 'text', content: `${callout[1]!.toUpperCase()}: ` } as Tok, { type: 'strong_close', tag: 'strong', nesting: -1 } as Tok);
      }
      await renderInlineBlock(inline, { x, maxW, size: 11, lh: 15.5, quoteDepth: quote, prefix, spaceAfter: list.length ? 3 : 6 });
      i += 2;
    } else if (t.type === 'fence' || t.type === 'code_block') {
      const padX = 8, cSize = 9, cLh = 13;
      const codeLines = wrapSpans([{ text: t.content.replace(/\n$/, ''), font: fMono, color: BLACK, size: cSize, pre: true }], USABLE - 2 * padX, cSize);
      y -= 2;
      for (const cl of codeLines) {
        ensureSpace(cLh);
        page.drawRectangle({ x: M, y: y - cLh, width: USABLE, height: cLh, color: rgb(0.95, 0.96, 0.97) });
        const lineText = cl.map((p) => p.text).join('');
        if (lineText) page.drawText(lineText, { x: M + padX, y: y - cSize * 0.92, size: cSize, font: fMono, color: BLACK });
        y -= cLh;
      }
      y -= 6;
    } else if (t.type === 'table_open') {
      const rows: { header: boolean; cells: Span[][] }[] = [];
      let cells: Span[][] = [];
      let header = false;
      for (i++; i < tokens.length && tokens[i]!.type !== 'table_close'; i++) {
        const x = tokens[i]!;
        if (x.type === 'thead_open') header = true;
        else if (x.type === 'tbody_open') header = false;
        else if (x.type === 'tr_open') cells = [];
        else if (x.type === 'th_open' || x.type === 'td_open') cells.push(inlineToSpans(tokens[i + 1]!, header));
        else if (x.type === 'tr_close') rows.push({ header, cells });
      }
      if (rows.length) {
        const cols = Math.max(1, ...rows.map((r) => r.cells.length));
        const colW = USABLE / cols, padX = 5, padY = 4, tSize = 9.5, tLh = 13;
        for (const r of rows) {
          const wrapped = Array.from({ length: cols }, (_, ci) => wrapSpans(r.cells[ci] ?? [], Math.max(20, colW - 2 * padX), tSize));
          const rowH = Math.max(1, ...wrapped.map((ls) => ls.length)) * tLh + 2 * padY;
          ensureSpace(rowH);
          const rowTop = y;
          for (let ci = 0; ci < cols; ci++) {
            const cx = M + ci * colW;
            page.drawRectangle({
              x: cx,
              y: rowTop - rowH,
              width: colW,
              height: rowH,
              ...(r.header ? { color: rgb(0.93, 0.94, 0.96) } : {}),
              borderColor: rgb(0.78, 0.8, 0.84),
              borderWidth: 0.5,
            });
            let cy = rowTop - padY;
            for (const line of wrapped[ci]!) {
              let tx = cx + padX;
              for (const p of line) {
                if (p.text.trim()) page.drawText(p.text, { x: tx, y: cy - tSize * 0.88, size: p.size, font: p.font, color: p.color });
                tx += p.w;
              }
              cy -= tLh;
            }
          }
          y -= rowH;
        }
        y -= 6;
      }
    } else if (t.type === 'hr') {
      ensureSpace(14);
      y -= 6;
      page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.75, color: rgb(0.75, 0.77, 0.8) });
      y -= 8;
    }
  }

  const bytes = await pdf.save();
  return new Blob([bytes as BlobPart], { type: 'application/pdf' });
}

/** HTML (de Word, de mammoth o pegado) → Markdown, con tablas e imágenes de la bóveda. */
export async function htmlToMarkdown(html: string, saveData?: (img: Blob) => Promise<string | null>): Promise<string> {
  const TurndownService = (await import('turndown')).default;
  const td = new TurndownService({ headingStyle: 'atx', bulletListMarker: '-', codeBlockStyle: 'fenced', emDelimiter: '*' });
  td.addRule('mediaImg', { filter: (n) => n.nodeName === 'IMG' && ((n as HTMLImageElement).getAttribute('src') ?? '').startsWith('media:'), replacement: (_c, n) => `![[${(n as HTMLImageElement).getAttribute('src')!.slice(6)}]]` });
  td.addRule('mark', { filter: ['mark'], replacement: (c) => `==${c}==` });
  td.addRule('table', {
    filter: 'table',
    replacement: (_c, node) => {
      const rows = [...(node as HTMLTableElement).querySelectorAll('tr')].map((tr) => [...tr.querySelectorAll('th,td')].map((c) => (c.textContent ?? '').replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim()));
      if (!rows.length) return '';
      const w = Math.max(...rows.map((r) => r.length));
      const line = (r: string[]) => `| ${Array.from({ length: w }, (_, i) => r[i] ?? '').join(' | ')} |`;
      return `\n\n${line(rows[0]!)}\n| ${Array(w).fill('---').join(' | ')} |\n${rows.slice(1).map(line).join('\n')}\n\n`;
    },
  });
  td.remove(['script', 'style', 'meta', 'title' as keyof HTMLElementTagNameMap]);
  // `<img src="data:…">`: se guarda en media/ con `saveData`; sin él (o si falla) se descarta, nunca base64 dentro del .md
  const dom = new DOMParser().parseFromString(sanitize(html), 'text/html');
  for (const im of [...dom.querySelectorAll('img[src^="data:" i]')]) {
    const m = /^data:(image\/(?:png|jpe?g|gif|webp|bmp|avif));base64,([\s\S]*)$/i.exec(im.getAttribute('src')!.trim());
    let name: string | null = null;
    try { if (m && saveData) name = await saveData(new Blob([Uint8Array.from(atob(m[2]!), (c) => c.charCodeAt(0))], { type: m[1]!.toLowerCase().replace('jpg', 'jpeg') })); } catch { /* base64 inválido: se descarta */ }
    if (name) im.setAttribute('src', `media:${name}`); else im.remove();
  }
  return td.turndown(dom.body.innerHTML).replace(/^(\s*)([-*]|\d+\.)\s{2,}/gm, '$1$2 ').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

export async function docxToMarkdown(bytes: Uint8Array): Promise<{ md: string; images: { name: string; data: Uint8Array }[] }> {
  const { docxToHtml } = await import('../io/extract');
  const { html, images } = await docxToHtml(bytes);
  return { md: await htmlToMarkdown(html), images };
}

export async function pdfToMarkdown(bytes: Uint8Array): Promise<{ md: string; scanned: boolean }> {
  const t = await pdfText(bytes);
  const sizes = t.pages.flatMap((p) => p.lines.map((l) => l.size)).sort((a, b) => a - b);
  const med = sizes[Math.floor(sizes.length / 2)] ?? 10;
  const out: string[] = [];
  for (const p of t.pages) {
    for (const l of p.lines) {
      if (l.size >= med * 1.6) out.push(`\n# ${l.text}\n`);
      else if (l.size >= med * 1.25) out.push(`\n## ${l.text}\n`);
      else if (/^[•·▪-]\s/.test(l.text)) out.push(`- ${l.text.slice(2)}`);
      else out.push(l.text);
    }
    out.push('');
  }
  const md = out.join('\n').replace(/([^\n])\n(?=[a-záéíóúñ])/g, '$1 ').replace(/\n{3,}/g, '\n\n').trim();
  return { md, scanned: md.length < 20 };
}
