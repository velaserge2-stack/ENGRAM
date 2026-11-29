/** Fences de código de CommonMark (``` y ~~~): `fence` es la apertura vigente ('' = fuera). Devuelve el nuevo estado y si la línea es un fence. */
export function fenceStep(fence: string, line: string, loose = false): { fence: string; isFence: boolean } {
  const f = (loose ? /^\s*(`{3,}|~{3,})([^\r]*)/ : /^ {0,3}(`{3,}|~{3,})([^\r]*)/).exec(line); // loose: fence dentro de un ítem de lista (sangría libre)
  // cierra el mismo carácter, al menos igual de largo y sin texto detrás; una apertura con ` no lleva ` en su info
  if (f && (!fence ? !(f[1]![0] === '`' && f[2]!.includes('`')) : f[1]![0] === fence[0] && f[1]!.length >= fence.length && !f[2]!.trim())) return { fence: fence ? '' : f[1]!, isFence: true };
  return { fence, isFence: false };
}
