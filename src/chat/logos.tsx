// Logos de los LLM de cada proveedor, en un solo color (hereda `currentColor`; la interfaz de Cristal no lleva color).
// Origen: lobehub/lobe-icons @0526048 (MIT), variantes mono sin nombre: gemini, groq, openrouter, kimi.
// Los proveedores nuevos (NVIDIA NIM, Mistral, Cerebras, DeepSeek, Together, OpenAI, xAI) llevan un monograma con su inicial, no su marca.
// Los logos son marcas de sus propietarios (Google, Groq, OpenRouter, Moonshot AI) y solo identifican al proveedor.
import type { ProviderId } from './providers';

const P: Partial<Record<ProviderId, string[]>> = {
  gemini: [
    'M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z',
  ],
  groq: [
    'M12.036 2c-3.853-.035-7 3-7.036 6.781-.035 3.782 3.055 6.872 6.908 6.907h2.42v-2.566h-2.292c-2.407.028-4.38-1.866-4.408-4.23-.029-2.362 1.901-4.298 4.308-4.326h.1c2.407 0 4.358 1.915 4.365 4.278v6.305c0 2.342-1.944 4.25-4.323 4.279a4.375 4.375 0 01-3.033-1.252l-1.851 1.818A7 7 0 0012.029 22h.092c3.803-.056 6.858-3.083 6.879-6.816v-6.5C18.907 4.963 15.817 2 12.036 2z',
  ],
  openrouter: [
    'M18.654 3.87a5.087 5.087 0 110 10.174L23.7 19.09c.64.641.187 1.737-.72 1.737H8.48a8.479 8.479 0 010-16.958h10.175zM8.479 7.26a5.087 5.087 0 100 10.176 5.087 5.087 0 000-10.175z',
  ],
  kimi: [
    'M21.846 0a1.923 1.923 0 110 3.846H20.15a.226.226 0 01-.227-.226V1.923C19.923.861 20.784 0 21.846 0z',
    'M11.065 11.199l7.257-7.2c.137-.136.06-.41-.116-.41H14.3a.164.164 0 00-.117.051l-7.82 7.756c-.122.12-.302.013-.302-.179V3.82c0-.127-.083-.23-.185-.23H3.186c-.103 0-.186.103-.186.23V19.77c0 .128.083.23.186.23h2.69c.103 0 .186-.102.186-.23v-3.25c0-.069.025-.135.069-.178l2.424-2.406a.158.158 0 01.205-.023l6.484 4.772a7.677 7.677 0 003.453 1.283c.108.012.2-.095.2-.23v-3.06c0-.117-.07-.212-.164-.227a5.028 5.028 0 01-2.027-.807l-5.613-4.064c-.117-.078-.132-.279-.028-.381z',
  ],
};

const MONO: Partial<Record<ProviderId, string>> = { nvidia: 'N', mistral: 'M', cerebras: 'C', deepseek: 'D', together: 'T', openai: 'O', xai: 'X', tokenrouter: 'R' };

/** Logo del LLM del proveedor. Decorativo (`aria-hidden`): quien lo usa pone el nombre en su `aria-label`. */
export function ProviderLogo(props: { provider: ProviderId; size?: number }) {
  const s = props.size ?? 12;
  return (
    <svg class="prov-logo" width={s} height={s} viewBox="0 0 24 24" fill="currentColor" fill-rule="evenodd" aria-hidden="true" focusable="false">
      {(P[props.provider] ?? []).map((d) => <path d={d} />)}
      {MONO[props.provider] && <text x="12" y="18" text-anchor="middle" font-size="17" font-weight="700" font-family="inherit" fill="currentColor" fill-rule="nonzero">{MONO[props.provider]}</text>}
    </svg>
  );
}
