/** Safari < 16.4 no tiene lookbehind (`(?<!…)`): su regex literal falla al cargar el módulo. Estas funciones lo emulan sin él. */

/** Coincidencias de `re` (sin lookbehind) que `ok` acepta, dado el carácter previo ('' al inicio); una rechazada reanuda en el siguiente punto, como el motor. */
export function matchesWhere(s: string, re: RegExp, ok: (m: RegExpExecArray, prev: string) => boolean): RegExpExecArray[] {
  const r = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
  const out: RegExpExecArray[] = [];
  for (let m; (m = r.exec(s)); ) {
    const prev = m.index ? Array.from(s.slice(Math.max(0, m.index - 2), m.index)).pop()! : '';
    if (ok(m, prev)) { out.push(m); if (!m[0]) r.lastIndex++; }
    else r.lastIndex = m.index + (r.unicode && s.codePointAt(m.index)! > 0xffff ? 2 : 1);
  }
  return out;
}

/** `(?<!X)re`: solo si el carácter anterior no cumple `bad`. */
export function matchesNotAfter(s: string, re: RegExp, bad: RegExp): RegExpExecArray[] {
  return matchesWhere(s, re, (_m, p) => !(p && bad.test(p)));
}

export function replaceWhere(s: string, re: RegExp, ok: (m: RegExpExecArray, prev: string) => boolean, fn: (m: RegExpExecArray) => string): string {
  let out = '', last = 0;
  for (const m of matchesWhere(s, re, ok)) { out += s.slice(last, m.index) + fn(m); last = m.index + m[0].length; }
  return out + s.slice(last);
}

export const replaceNotAfter = (s: string, re: RegExp, bad: RegExp, fn: (m: RegExpExecArray) => string): string => replaceWhere(s, re, (_m, p) => !(p && bad.test(p)), fn);
