# Cabeceras HTTP pendientes (R09b)

Estado: **sin hosting decidido**. Hoy solo existe la `<meta http-equiv="Content-Security-Policy">` de `index.html`. Las directivas que una `<meta>` no puede aplicar se dejan aquí, listas para pegar cuando exista el hosting.

## Qué no funciona en `<meta>`
- `frame-ancestors` (anti-clickjacking): solo en cabecera.
- `X-Frame-Options`, `Strict-Transport-Security`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`, `X-Content-Type-Options`: solo en cabecera.
- `Referrer-Policy` sí va en `<meta name="referrer">` (ya añadida en `index.html`); la cabecera la sustituye y debe coincidir.

## Aviso importante: `frame-ancestors`
La página de presentación embebe la propia app en un `<iframe>` del mismo origen (`src/welcome/demo.tsx`, `./?demo=1`). Por eso **no** usar `frame-ancestors 'none'` ni `X-Frame-Options: DENY`: romperían la demo. Se usa `'self'` / `SAMEORIGIN`. Verificar con `npm run e2e:demo` tras desplegar.

## Bloque CSP (cabecera; idéntico a la meta más `frame-ancestors`)
```
default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; worker-src 'self' blob:; connect-src 'self' https://generativelanguage.googleapis.com https://api.groq.com https://openrouter.ai https://api.moonshot.ai https://integrate.api.nvidia.com https://api.mistral.ai https://api.cerebras.ai https://api.deepseek.com https://api.together.xyz https://api.openai.com https://api.x.ai https://api.tokenrouter.com; manifest-src 'self'; frame-src 'self'; frame-ancestors 'self'; object-src 'none'; base-uri 'self'; form-action 'none'
```
Si se elimina la `<meta>` CSP tras activar la cabecera, actualizar `tests/chat-config.test.ts` (lee la meta). Los 12 hosts de `connect-src` deben seguir igual que `PROVIDERS[*].host`.

## `vercel.json` (listo para pegar; no existe todavía)
```json
{
  "headers": [
    {
      "source": "/(.*)",
      "headers": [
        { "key": "Content-Security-Policy", "value": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; worker-src 'self' blob:; connect-src 'self' https://generativelanguage.googleapis.com https://api.groq.com https://openrouter.ai https://api.moonshot.ai https://integrate.api.nvidia.com https://api.mistral.ai https://api.cerebras.ai https://api.deepseek.com https://api.together.xyz https://api.openai.com https://api.x.ai https://api.tokenrouter.com; manifest-src 'self'; frame-src 'self'; frame-ancestors 'self'; object-src 'none'; base-uri 'self'; form-action 'none'" },
        { "key": "Strict-Transport-Security", "value": "max-age=31536000; includeSubDomains" },
        { "key": "X-Content-Type-Options", "value": "nosniff" },
        { "key": "X-Frame-Options", "value": "SAMEORIGIN" },
        { "key": "Referrer-Policy", "value": "strict-origin-when-cross-origin" },
        { "key": "Permissions-Policy", "value": "camera=(), geolocation=(), payment=(), usb=(), microphone=(self)" },
        { "key": "Cross-Origin-Opener-Policy", "value": "same-origin" }
      ]
    }
  ]
}
```

## `_headers` (Netlify / Cloudflare Pages)
Misma lista, una línea por cabecera bajo `/*`:
```
/*
  Content-Security-Policy: <mismo valor que arriba>
  Strict-Transport-Security: max-age=31536000; includeSubDomains
  X-Content-Type-Options: nosniff
  X-Frame-Options: SAMEORIGIN
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), geolocation=(), payment=(), usb=(), microphone=(self)
  Cross-Origin-Opener-Policy: same-origin
```

## Pendientes antes de activar
- `microphone=(self)`: el dictado del Asistente lo necesita; confirmar en Safari real.
- `upgrade-insecure-requests`: no añadido; la app solo pide recursos relativos, pero en `localhost` puede interferir. Decidir con el hosting.
- `base: './'` en `vite.config.ts` (GitHub Pages): con hosting en raíz valorar `/`; revisar scope del SW y manifest.
- `HSTS preload`: no incluido; decidir tras probar el dominio.
- `style-src 'unsafe-inline'`: se mantiene (estilos inline de Preact); documentado.
