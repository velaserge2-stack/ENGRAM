# Instrucciones para trabajadores (Sonnet, effort alto)
Lee CLAUDE.md, docs/audit/bugs/PLAN.md y TRIAJE.md (tu lote y los hallazgos citados en docs/audit/bugs/<area>.md). Estás en tu propio git worktree: trabaja ahí.
- Toca SOLO los archivos exclusivos de tu lote. Si un arreglo exige otro archivo, no lo edites: anótalo en tu reporte.
- Por cada bug: skills `superpowers:systematic-debugging` (confirma que existe leyendo/ejecutando), `superpowers:test-driven-development` (test que FALLA antes y pasa después; si no es testeable con Vitest, dilo), `ponytail` (cambio mínimo) y `caveman:surgical-patch`. Un commit por bug, mensaje en español: `B-<id>: <qué>` + líneas
  Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>
  Claude-Session: https://claude.ai/code/session_01YXSqtPuG6ZDuucxDyf9ZJk
- Si el bug resulta falso al reproducirlo, no lo "arregles": repórtalo.
- Sin cambios de formato de archivo, sin red nueva, sin dependencias, sin textos de UI sin `t()` (claves i18n nuevas: pídelas en tu reporte, no edites i18n/*.json), sin tocar theme-cristal.css, graphify-out ni docs.
- Puerta: `npm test` y `npm run typecheck` limpios, más los e2e de tu lote (`npm run build` antes). Usa `graphify explain/query` para ubicar código.
- No hagas push. Reporte ≤ 12 líneas: bug → commit → test; falsos; archivos extra pedidos; riesgos.
