/**
 * Ticket 813: one registry of CLI and company marks, shared by the desktop, the phone site and the native phone.
 * Paths are bundled. Nothing is loaded from the network.
 *
 * Licence (checked 2 Nov 2026):
 * - simple-icons 16.36.0 is CC0-1.0. CC0 does not waive trademarks. Used for Claude, Anthropic, Google Gemini,
 *   Google and Cursor (slugs claude, anthropic, googlegemini, google, cursor). Kimi is listed there too; the path
 *   bundled here is the LobeHub mono mark. OpenAI, Grok, xAI and Antigravity are not in that simple-icons release
 *   (OpenAI was removed at the owner's request).
 * - @lobehub/icons (MIT, copyright 2023 LobeHub; notice kept below) supplies Grok, xAI, OpenAI, Kimi and Antigravity.
 *   The MIT grant covers the drawing. The names and marks stay the owners' trademarks and are used here only to
 *   identify the CLI or account a person already uses. No endorsement is stated.
 * - API key, subscription, MCP server, terminal and browser are original geometric marks (no third-party mark).
 *
 * MIT notice for the four LobeHub paths: Copyright (c) 2023 LobeHub. Permission is granted to use, copy, modify,
 * merge, publish, distribute, sublicense and sell copies, provided this notice is kept. The software is provided
 * as is, without warranty.
 *
 * Every brand path is a single-colour mark, so the UI paints it with currentColor (light and dark follow the text).
 *
 * Ticket 837: each CLI mark also has its vendor colours (`colour`). Vendor rules checked 3 Nov 2026: Anthropic ("no alterations of
 * our trademarks (changes to color, font, proportion...)"), xAI (logos only "exactly as provided... without any alteration") and Google
 * ("do not remove, distort, or alter any element of a Google Brand Feature") forbid recolouring or reshaping. So a colour mark is the
 * vendor's OWN colour or nothing: Claude orange; Gemini and Antigravity multi-colour art (LobeHub MIT drawing, notice above);
 * Grok and Cursor are black marks that Cursor and xAI supply in black or white, painted 'ink' (the foreground token: black on light,
 * white on dark). The mono path stays for surfaces that must keep their own colour (amber or red cards, metered accounts).
 */
export const BRAND_ICON_SIZES = [12, 14, 16, 20] as const;
export type BrandIconSize = (typeof BRAND_ICON_SIZES)[number];

/** Token name in @idx/tokens `size` for each pixel size. */
export const BRAND_ICON_SIZE_TOKEN: Record<BrandIconSize, 'icon-status' | 'icon-sm' | 'icon' | 'icon-lg'> = {
  12: 'icon-status',
  14: 'icon-sm',
  16: 'icon',
  20: 'icon-lg',
};

/** The size names components pass. Pixel numbers stay in this file. */
export const BRAND_ICON_TOKENS = ['icon-status', 'icon-sm', 'icon', 'icon-lg'] as const;
export type BrandIconToken = (typeof BRAND_ICON_TOKENS)[number];

export const BRAND_ICON_IDS = [
  'claude', 'anthropic', 'gemini', 'google', 'grok', 'xai', 'cursor', 'antigravity', 'kimi', 'opencode', 'openai', 'codex', 'dsh',
  'api-key', 'subscription', 'mcp', 'terminal', 'browser',
] as const;
export type BrandIconId = (typeof BRAND_ICON_IDS)[number];

export interface BrandIconDef {
  readonly id: BrandIconId;
  /** Spoken name when the icon is the only label. */
  readonly label: string;
  readonly viewBox: '0 0 24 24';
  readonly paths: readonly string[];
  /** True: fill with currentColor. False would mean fixed brand colours (none of these marks need that). */
  readonly mono: true;
  readonly source: 'simple-icons' | 'lobehub' | 'idx';
}

/**
 * flat: one vendor colour (`fill`). ink: the vendor mark is black or white, so the UI paints it with the foreground token.
 * art: vendor artwork with gradients; `markup` is trusted bundled SVG whose ids start with `{id}` (replace it per instance with
 * `brandColourMarkup`, so two copies on one page never share a gradient id).
 */
/** Ticket 837: the vendor's own colours (BRAND_COLOUR), when it publishes any. Generic marks have none. */
export type BrandColour =
  | { readonly kind: 'flat'; readonly fill: string }
  | { readonly kind: 'ink' }
  | { readonly kind: 'art'; readonly markup: string };

/** The art markup with its ids made unique for one instance (letters and digits only). */
export function brandColourMarkup(markup: string, uid: string): string {
  return markup.split('{id}').join(`brand${uid.replace(/[^a-zA-Z0-9]/g, '')}`);
}

/** Ticket 837 contrast notes (WCAG graphics need 3:1): on the dark surface every colour passes (Claude 5.5, Gemini blue 4.9, Antigravity 4.9+). On light, Claude orange is 2.9 to 3.1 and the yellow/green parts of the multi-colour marks are lower; the vendors allow no darker variant, so the words beside or in the tooltip carry the name (colour is never the only cue). IDX-1170 (colour lane T) re-measured Claude's #D97757 on the live light look: 2.87:1 on the window and 2.65:1 on the sidebar, and it sits at hue 39, between the amber (Needs you, h 54-68) and red (danger, h 22) status colours, 0.066 OKLab from `danger` in dark. Under the meaning map (docs/design/design-language.md §0) a vendor colour must never read as a status, so the mark is monochrome by default and the vendor colour is an opt-in that renders mono wherever it cannot reach 3:1 (lane S owns the switch in `ui/BrandIcon.tsx` and the `cliMarkColour` default). */
const GEMINI_ART = `<path d="M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z" fill="#3186FF"/><path d="M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z" fill="url(#{id}-0)"/><path d="M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z" fill="url(#{id}-1)"/><path d="M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z" fill="url(#{id}-2)"/><defs><linearGradient gradientUnits="userSpaceOnUse" id="{id}-0" x1="7" x2="11" y1="15.5" y2="12"><stop stop-color="#08B962"/><stop offset="1" stop-color="#08B962" stop-opacity="0"/></linearGradient><linearGradient gradientUnits="userSpaceOnUse" id="{id}-1" x1="8" x2="11.5" y1="5.5" y2="11"><stop stop-color="#F94543"/><stop offset="1" stop-color="#F94543" stop-opacity="0"/></linearGradient><linearGradient gradientUnits="userSpaceOnUse" id="{id}-2" x1="3.5" x2="17.5" y1="13.5" y2="12"><stop stop-color="#FABC12"/><stop offset=".46" stop-color="#FABC12" stop-opacity="0"/></linearGradient></defs>`;
const ANTIGRAVITY_ART = `<mask height="23" id="{id}-0" maskUnits="userSpaceOnUse" width="24" x="0" y="1"><path d="M21.751 22.607c1.34 1.005 3.35.335 1.508-1.508C17.73 15.74 18.904 1 12.037 1 5.17 1 6.342 15.74.815 21.1c-2.01 2.009.167 2.511 1.507 1.506 5.192-3.517 4.857-9.714 9.715-9.714 4.857 0 4.522 6.197 9.714 9.715z" fill="#fff"/></mask><g mask="url(#{id}-0)"><g filter="url(#{id}-1)"><path d="M-1.018-3.992c-.408 3.591 2.686 6.89 6.91 7.37 4.225.48 7.98-2.043 8.387-5.633.408-3.59-2.686-6.89-6.91-7.37-4.225-.479-7.98 2.043-8.387 5.633z" fill="#FFE432"/></g><g filter="url(#{id}-2)"><path d="M15.269 7.747c1.058 4.557 5.691 7.374 10.348 6.293 4.657-1.082 7.575-5.653 6.516-10.21-1.058-4.556-5.691-7.374-10.348-6.292-4.657 1.082-7.575 5.653-6.516 10.21z" fill="#FC413D"/></g><g filter="url(#{id}-3)"><path d="M-12.443 10.804c1.338 4.703 7.36 7.11 13.453 5.378 6.092-1.733 9.947-6.95 8.61-11.652C8.282-.173 2.26-2.58-3.833-.848-9.925.884-13.78 6.1-12.443 10.804z" fill="#00B95C"/></g><g filter="url(#{id}-4)"><path d="M-12.443 10.804c1.338 4.703 7.36 7.11 13.453 5.378 6.092-1.733 9.947-6.95 8.61-11.652C8.282-.173 2.26-2.58-3.833-.848-9.925.884-13.78 6.1-12.443 10.804z" fill="#00B95C"/></g><g filter="url(#{id}-5)"><path d="M-7.608 14.703c3.352 3.424 9.126 3.208 12.896-.483 3.77-3.69 4.108-9.459.756-12.883C2.69-2.087-3.083-1.871-6.853 1.82c-3.77 3.69-4.108 9.458-.755 12.883z" fill="#00B95C"/></g><g filter="url(#{id}-6)"><path d="M9.932 27.617c1.04 4.482 5.384 7.303 9.7 6.3 4.316-1.002 6.971-5.448 5.93-9.93-1.04-4.483-5.384-7.304-9.7-6.301-4.316 1.002-6.971 5.448-5.93 9.93z" fill="#3186FF"/></g><g filter="url(#{id}-7)"><path d="M2.572-8.185C.392-3.329 2.778 2.472 7.9 4.771c5.122 2.3 11.042.227 13.222-4.63 2.18-4.855-.205-10.656-5.327-12.955-5.122-2.3-11.042-.227-13.222 4.63z" fill="#FBBC04"/></g><g filter="url(#{id}-8)"><path d="M-3.267 38.686c-5.277-2.072 3.742-19.117 5.984-24.83 2.243-5.712 8.34-8.664 13.616-6.592 5.278 2.071 11.533 13.482 9.29 19.195-2.242 5.713-23.613 14.298-28.89 12.227z" fill="#3186FF"/></g><g filter="url(#{id}-9)"><path d="M28.71 17.471c-1.413 1.649-5.1.808-8.236-1.878-3.135-2.687-4.531-6.201-3.118-7.85 1.412-1.649 5.1-.808 8.235 1.878s4.532 6.2 3.119 7.85z" fill="#749BFF"/></g><g filter="url(#{id}-10)"><path d="M18.163 9.077c5.81 3.93 12.502 4.19 14.946.577 2.443-3.612-.287-9.727-6.098-13.658-5.81-3.931-12.502-4.19-14.946-.577-2.443 3.612.287 9.727 6.098 13.658z" fill="#FC413D"/></g><g filter="url(#{id}-11)"><path d="M-.915 2.684c-1.44 3.473-.97 6.967 1.05 7.804 2.02.837 4.824-1.3 6.264-4.772 1.44-3.473.97-6.967-1.05-7.804-2.02-.837-4.824 1.3-6.264 4.772z" fill="#FFEE48"/></g></g><defs><filter color-interpolation-filters="sRGB" filterUnits="userSpaceOnUse" height="17.587" id="{id}-1" width="19.838" x="-3.288" y="-11.917"><feFlood flood-opacity="0" result="BackgroundImageFix"/><feBlend in="SourceGraphic" in2="BackgroundImageFix" result="shape"/><feGaussianBlur result="effect1_foregroundBlur_977_115" stdDeviation="1.117"/></filter><filter color-interpolation-filters="sRGB" filterUnits="userSpaceOnUse" height="38.565" id="{id}-2" width="38.9" x="4.251" y="-13.493"><feFlood flood-opacity="0" result="BackgroundImageFix"/><feBlend in="SourceGraphic" in2="BackgroundImageFix" result="shape"/><feGaussianBlur result="effect1_foregroundBlur_977_115" stdDeviation="5.4"/></filter><filter color-interpolation-filters="sRGB" filterUnits="userSpaceOnUse" height="36.517" id="{id}-3" width="40.955" x="-21.889" y="-10.592"><feFlood flood-opacity="0" result="BackgroundImageFix"/><feBlend in="SourceGraphic" in2="BackgroundImageFix" result="shape"/><feGaussianBlur result="effect1_foregroundBlur_977_115" stdDeviation="4.591"/></filter><filter color-interpolation-filters="sRGB" filterUnits="userSpaceOnUse" height="36.517" id="{id}-4" width="40.955" x="-21.889" y="-10.592"><feFlood flood-opacity="0" result="BackgroundImageFix"/><feBlend in="SourceGraphic" in2="BackgroundImageFix" result="shape"/><feGaussianBlur result="effect1_foregroundBlur_977_115" stdDeviation="4.591"/></filter><filter color-interpolation-filters="sRGB" filterUnits="userSpaceOnUse" height="36.595" id="{id}-5" width="36.632" x="-19.099" y="-10.278"><feFlood flood-opacity="0" result="BackgroundImageFix"/><feBlend in="SourceGraphic" in2="BackgroundImageFix" result="shape"/><feGaussianBlur result="effect1_foregroundBlur_977_115" stdDeviation="4.591"/></filter><filter color-interpolation-filters="sRGB" filterUnits="userSpaceOnUse" height="34.087" id="{id}-6" width="33.533" x=".981" y="8.758"><feFlood flood-opacity="0" result="BackgroundImageFix"/><feBlend in="SourceGraphic" in2="BackgroundImageFix" result="shape"/><feGaussianBlur result="effect1_foregroundBlur_977_115" stdDeviation="4.363"/></filter><filter color-interpolation-filters="sRGB" filterUnits="userSpaceOnUse" height="35.276" id="{id}-7" width="35.978" x="-6.143" y="-21.659"><feFlood flood-opacity="0" result="BackgroundImageFix"/><feBlend in="SourceGraphic" in2="BackgroundImageFix" result="shape"/><feGaussianBlur result="effect1_foregroundBlur_977_115" stdDeviation="3.954"/></filter><filter color-interpolation-filters="sRGB" filterUnits="userSpaceOnUse" height="46.523" id="{id}-8" width="45.114" x="-11.96" y="-.46"><feFlood flood-opacity="0" result="BackgroundImageFix"/><feBlend in="SourceGraphic" in2="BackgroundImageFix" result="shape"/><feGaussianBlur result="effect1_foregroundBlur_977_115" stdDeviation="3.531"/></filter><filter color-interpolation-filters="sRGB" filterUnits="userSpaceOnUse" height="24.054" id="{id}-9" width="25.094" x="10.485" y=".58"><feFlood flood-opacity="0" result="BackgroundImageFix"/><feBlend in="SourceGraphic" in2="BackgroundImageFix" result="shape"/><feGaussianBlur result="effect1_foregroundBlur_977_115" stdDeviation="3.159"/></filter><filter color-interpolation-filters="sRGB" filterUnits="userSpaceOnUse" height="30.007" id="{id}-10" width="33.508" x="5.833" y="-12.467"><feFlood flood-opacity="0" result="BackgroundImageFix"/><feBlend in="SourceGraphic" in2="BackgroundImageFix" result="shape"/><feGaussianBlur result="effect1_foregroundBlur_977_115" stdDeviation="2.669"/></filter><filter color-interpolation-filters="sRGB" filterUnits="userSpaceOnUse" height="26.151" id="{id}-11" width="22.194" x="-8.355" y="-8.876"><feFlood flood-opacity="0" result="BackgroundImageFix"/><feBlend in="SourceGraphic" in2="BackgroundImageFix" result="shape"/><feGaussianBlur result="effect1_foregroundBlur_977_115" stdDeviation="3.303"/></filter></defs>`;

/** The dominant fill of each vendor-coloured mark: what the 3:1 check (renderer `ui/brandContrast.ts`) measures. Ink marks have none. */
export const BRAND_DOMINANT: Partial<Record<BrandIconId, string>> = { claude: '#D97757', gemini: '#3186FF', antigravity: '#3186FF', dsh: '#4D6BFE' };

export const BRAND_COLOUR: Partial<Record<BrandIconId, BrandColour>> = {
  claude: { kind: 'flat', fill: '#D97757' },
  gemini: { kind: 'art', markup: GEMINI_ART },
  antigravity: { kind: 'art', markup: ANTIGRAVITY_ART },
  grok: { kind: 'ink' },
  cursor: { kind: 'ink' },
  // Moonshot's mark is black (simple-icons moonshotai, #000). Kimi uses that mark in the foreground ink.
  kimi: { kind: 'ink' },
  // IDX-1167: Codex takes the foreground ink like the OpenAI mark it wears.
  codex: { kind: 'ink' },
  // OpenCode's simple mark is one ink (brand page: #1F1F1F on light, #EEEEEE on dark). Foreground ink, not a new colour.
  opencode: { kind: 'ink' },
  // DeepSeek's whale is #4D6BFE (brandfetch.com/deepseek.com, measured on the supplied mark).
  dsh: { kind: 'flat', fill: '#4D6BFE' },
};

const box = '0 0 24 24' as const;

export const BRAND_ICONS: Record<BrandIconId, BrandIconDef> = {
  claude: { id: 'claude', label: 'Claude', viewBox: box, mono: true, source: 'simple-icons', paths: ['m4.7144 15.9555 4.7174-2.6471.079-.2307-.079-.1275h-.2307l-.7893-.0486-2.6956-.0729-2.3375-.0971-2.2646-.1214-.5707-.1215-.5343-.7042.0546-.3522.4797-.3218.686.0608 1.5179.1032 2.2767.1578 1.6514.0972 2.4468.255h.3886l.0546-.1579-.1336-.0971-.1032-.0972L6.973 9.8356l-2.55-1.6879-1.3356-.9714-.7225-.4918-.3643-.4614-.1578-1.0078.6557-.7225.8803.0607.2246.0607.8925.686 1.9064 1.4754 2.4893 1.8336.3643.3035.1457-.1032.0182-.0728-.164-.2733-1.3539-2.4467-1.445-2.4893-.6435-1.032-.17-.6194c-.0607-.255-.1032-.4674-.1032-.7285L6.287.1335 6.6997 0l.9957.1336.419.3642.6192 1.4147 1.0018 2.2282 1.5543 3.0296.4553.8985.2429.8318.091.255h.1579v-.1457l.1275-1.706.2368-2.0947.2307-2.6957.0789-.7589.3764-.9107.7468-.4918.5828.2793.4797.686-.0668.4433-.2853 1.8517-.5586 2.9021-.3643 1.9429h.2125l.2429-.2429.9835-1.3053 1.6514-2.0643.7286-.8196.85-.9046.5464-.4311h1.0321l.759 1.1293-.34 1.1657-1.0625 1.3478-.8804 1.1414-1.2628 1.7-.7893 1.36.0729.1093.1882-.0183 2.8535-.607 1.5421-.2794 1.8396-.3157.8318.3886.091.3946-.3278.8075-1.967.4857-2.3072.4614-3.4364.8136-.0425.0304.0486.0607 1.5482.1457.6618.0364h1.621l3.0175.2247.7892.522.4736.6376-.079.4857-1.2142.6193-1.6393-.3886-3.825-.9107-1.3113-.3279h-.1822v.1093l1.0929 1.0686 2.0035 1.8092 2.5075 2.3314.1275.5768-.3218.4554-.34-.0486-2.2039-1.6575-.85-.7468-1.9246-1.621h-.1275v.17l.4432.6496 2.3436 3.5214.1214 1.0807-.17.3521-.6071.2125-.6679-.1214-1.3721-1.9246L14.38 17.959l-1.1414-1.9428-.1397.079-.674 7.2552-.3156.3703-.7286.2793-.6071-.4614-.3218-.7468.3218-1.4753.3886-1.9246.3157-1.53.2853-1.9004.17-.6314-.0121-.0425-.1397.0182-1.4328 1.9672-2.1796 2.9446-1.7243 1.8456-.4128.164-.7164-.3704.0667-.6618.4008-.5889 2.386-3.0357 1.4389-1.882.929-1.0868-.0062-.1579h-.0546l-6.3385 4.1164-1.1293.1457-.4857-.4554.0608-.7467.2307-.2429 1.9064-1.3114Z'] },
  anthropic: { id: 'anthropic', label: 'Anthropic', viewBox: box, mono: true, source: 'simple-icons', paths: ['M17.3041 3.541h-3.6718l6.696 16.918H24Zm-10.6082 0L0 20.459h3.7442l1.3693-3.5527h7.0052l1.3693 3.5528h3.7442L10.5363 3.5409Zm-.3712 10.2232 2.2914-5.9456 2.2914 5.9456Z'] },
  gemini: { id: 'gemini', label: 'Gemini', viewBox: box, mono: true, source: 'simple-icons', paths: ['M11.04 19.32Q12 21.51 12 24q0-2.49.93-4.68.96-2.19 2.58-3.81t3.81-2.55Q21.51 12 24 12q-2.49 0-4.68-.93a12.3 12.3 0 0 1-3.81-2.58 12.3 12.3 0 0 1-2.58-3.81Q12 2.49 12 0q0 2.49-.96 4.68-.93 2.19-2.55 3.81a12.3 12.3 0 0 1-3.81 2.58Q2.49 12 0 12q2.49 0 4.68.96 2.19.93 3.81 2.55t2.55 3.81'] },
  google: { id: 'google', label: 'Google', viewBox: box, mono: true, source: 'simple-icons', paths: ['M12.48 10.92v3.28h7.84c-.24 1.84-.853 3.187-1.787 4.133-1.147 1.147-2.933 2.4-6.053 2.4-4.827 0-8.6-3.893-8.6-8.72s3.773-8.72 8.6-8.72c2.6 0 4.507 1.027 5.907 2.347l2.307-2.307C18.747 1.44 16.133 0 12.48 0 5.867 0 .307 5.387.307 12s5.56 12 12.173 12c3.573 0 6.267-1.173 8.373-3.36 2.16-2.16 2.84-5.213 2.84-7.667 0-.76-.053-1.467-.173-2.053H12.48z'] },
  grok: { id: 'grok', label: 'Grok', viewBox: box, mono: true, source: 'lobehub', paths: ['M9.27 15.29l7.978-5.897c.391-.29.95-.177 1.137.272.98 2.369.542 5.215-1.41 7.169-1.951 1.954-4.667 2.382-7.149 1.406l-2.711 1.257c3.889 2.661 8.611 2.003 11.562-.953 2.341-2.344 3.066-5.539 2.388-8.42l.006.007c-.983-4.232.242-5.924 2.75-9.383.06-.082.12-.164.179-.248l-3.301 3.305v-.01L9.267 15.292M7.623 16.723c-2.792-2.67-2.31-6.801.071-9.184 1.761-1.763 4.647-2.483 7.166-1.425l2.705-1.25a7.808 7.808 0 00-1.829-1A8.975 8.975 0 005.984 5.83c-2.533 2.536-3.33 6.436-1.962 9.764 1.022 2.487-.653 4.246-2.34 6.022-.599.63-1.199 1.259-1.682 1.925l7.62-6.815'] },
  xai: { id: 'xai', label: 'xAI', viewBox: box, mono: true, source: 'lobehub', paths: ['M6.469 8.776L16.512 23h-4.464L2.005 8.776H6.47zm-.004 7.9l2.233 3.164L6.467 23H2l4.465-6.324zM22 2.582V23h-3.659V7.764L22 2.582zM22 1l-9.952 14.095-2.233-3.163L17.533 1H22z'] },
  cursor: { id: 'cursor', label: 'Cursor', viewBox: box, mono: true, source: 'simple-icons', paths: ['M11.503.131 1.891 5.678a.84.84 0 0 0-.42.726v11.188c0 .3.162.575.42.724l9.609 5.55a1 1 0 0 0 .998 0l9.61-5.55a.84.84 0 0 0 .42-.724V6.404a.84.84 0 0 0-.42-.726L12.497.131a1.01 1.01 0 0 0-.996 0M2.657 6.338h18.55c.263 0 .43.287.297.515L12.23 22.918c-.062.107-.229.064-.229-.06V12.335a.59.59 0 0 0-.295-.51l-9.11-5.257c-.109-.063-.064-.23.061-.23'] },
  antigravity: { id: 'antigravity', label: 'Antigravity', viewBox: box, mono: true, source: 'lobehub', paths: ['M21.751 22.607c1.34 1.005 3.35.335 1.508-1.508C17.73 15.74 18.904 1 12.037 1 5.17 1 6.342 15.74.815 21.1c-2.01 2.009.167 2.511 1.507 1.506 5.192-3.517 4.857-9.714 9.715-9.714 4.857 0 4.522 6.197 9.714 9.715z'] },
  // DeepSeek whale, simple-icons 16.18.0 (CC0), colour #4D6BFE. https://cdn.jsdelivr.net/npm/simple-icons@16.18.0/icons/deepseek.svg
  dsh: { id: 'dsh', label: 'DeepSeek Harness', viewBox: box, mono: true, source: 'simple-icons', paths: ['M23.748 4.651c-.254-.124-.364.113-.512.233-.051.04-.094.09-.137.137-.372.397-.806.657-1.373.626-.829-.046-1.537.214-2.163.848-.133-.782-.575-1.248-1.247-1.548-.352-.155-.708-.311-.955-.65-.172-.24-.219-.509-.305-.774-.055-.16-.11-.323-.293-.35-.2-.031-.278.136-.356.276-.313.572-.434 1.202-.422 1.84.027 1.436.633 2.58 1.838 3.393.137.094.172.187.129.323-.082.28-.18.553-.266.833-.055.179-.137.218-.328.14a5.5 5.5 0 0 1-1.737-1.179c-.857-.828-1.631-1.743-2.597-2.46a12 12 0 0 0-.689-.47c-.985-.957.13-1.743.387-1.836.27-.098.094-.433-.778-.428-.872.003-1.67.295-2.687.685a3 3 0 0 1-.465.136 9.6 9.6 0 0 0-2.883-.101c-1.885.21-3.39 1.1-4.497 2.622C.082 8.776-.231 10.854.152 13.02c.403 2.284 1.568 4.175 3.36 5.653 1.857 1.533 3.997 2.284 6.438 2.14 1.482-.085 3.132-.284 4.994-1.86.47.234.962.328 1.78.398.629.058 1.235-.031 1.705-.129.735-.155.684-.836.418-.961-2.155-1.004-1.682-.595-2.112-.926 1.095-1.295 2.768-3.598 3.284-6.733.05-.346.115-.834.108-1.114-.004-.171.035-.238.23-.257a4.2 4.2 0 0 0 1.545-.475c1.397-.763 1.96-2.016 2.093-3.517.02-.23-.004-.467-.247-.588M11.58 18.168c-2.088-1.642-3.101-2.183-3.52-2.16-.39.024-.32.472-.234.763.09.288.207.487.371.74.114.167.192.416-.113.603-.673.416-1.842-.14-1.897-.168-1.361-.801-2.5-1.86-3.301-3.306-.775-1.393-1.225-2.888-1.299-4.482-.02-.385.094-.522.477-.592a4.7 4.7 0 0 1 1.53-.038c2.131.311 3.946 1.264 5.467 2.774.868.86 1.525 1.887 2.202 2.89.72 1.066 1.494 2.082 2.48 2.915.348.291.626.513.892.677-.802.09-2.14.109-3.055-.615zm1.001-6.44a.306.306 0 0 1 .415-.287.3.3 0 0 1 .113.074.3.3 0 0 1 .086.214c0 .17-.136.307-.308.307a.303.303 0 0 1-.306-.307m3.11 1.596c-.2.081-.4.151-.591.16a1.25 1.25 0 0 1-.798-.254c-.274-.23-.47-.358-.551-.758a1.7 1.7 0 0 1 .015-.588c.07-.327-.007-.537-.238-.727-.188-.156-.426-.199-.689-.199a.6.6 0 0 1-.254-.078.253.253 0 0 1-.114-.358 1 1 0 0 1 .192-.21c.356-.202.767-.136 1.146.016.352.144.618.408 1.001.782.392.451.462.576.685.915.176.264.336.536.446.848.066.194-.02.353-.25.45'] },
  // Moonshot AI mark (Kimi), simple-icons 16.18.0, black. https://cdn.jsdelivr.net/npm/simple-icons@16.18.0/icons/moonshotai.svg
  kimi: { id: 'kimi', label: 'Kimi', viewBox: box, mono: true, source: 'simple-icons', paths: ['m1.053 16.91 9.538 2.55a21 20.981 0 0 0 .06 2.031l5.956 1.592a12 11.99 0 0 1-15.554-6.172m-1.02-5.79 11.352 3.035a21 20.981 0 0 0-.469 2.01l10.817 2.89a12 11.99 0 0 1-1.845 2.004L.658 15.918a12 11.99 0 0 1-.625-4.796m1.593-5.146L13.573 9.17a21 20.981 0 0 0-1.01 1.874l11.297 3.02a21 20.981 0 0 1-.67 2.362l-11.55-3.087L.125 10.26a12 11.99 0 0 1 1.499-4.285ZM6.067 1.58l11.285 3.016a21 20.981 0 0 0-1.688 1.719l7.824 2.091a21 20.981 0 0 1 .513 2.664L2.107 5.218a12 11.99 0 0 1 3.96-3.638M21.68 4.866 7.222 1.003A12 11.99 0 0 1 21.68 4.866'] },
  // OpenCode simple mark (one ink, open counter). Official paths from packages/ui logo.tsx, placed on the 24 grid. https://github.com/anomalyco/opencode/blob/dev/packages/ui/src/components/logo.tsx and https://opencode.ai/brand
  opencode: { id: 'opencode', label: 'OpenCode', viewBox: box, mono: true, source: 'idx', paths: ['M16 6H8V18H16V6ZM20 22H4V2H20V22Z'] },
  openai: { id: 'openai', label: 'OpenAI', viewBox: box, mono: true, source: 'lobehub', paths: ['M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z'] },
  // IDX-1167: Codex wears the OpenAI mark (the bundled LobeHub drawing); no separate Codex drawing and no vendor colour is invented.
  codex: { id: 'codex', label: 'Codex', viewBox: box, mono: true, source: 'lobehub', paths: ['M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z'] },
  'api-key': { id: 'api-key', label: 'API key', viewBox: box, mono: true, source: 'idx', paths: ['M14.5 9.5a3 3 0 1 0-2.83 3l-.67.67V15h-2v2h-2v2h3.5v-2.5l2.17-2.17A3 3 0 0 0 14.5 9.5zm0-1.5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3z'] },
  subscription: { id: 'subscription', label: 'Subscription', viewBox: box, mono: true, source: 'idx', paths: ['M4 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7zm2 .5h12V9H6V7.5z'] },
  mcp: { id: 'mcp', label: 'MCP server', viewBox: box, mono: true, source: 'idx', paths: ['M8 9a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zm8 11a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM9.2 8.1l6.2 7.1-1.3 1.1-6.2-7.1z'] },
  terminal: { id: 'terminal', label: 'Terminal', viewBox: box, mono: true, source: 'idx', paths: ['M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zm2.2 3.2 3.3 2.3-3.3 2.3 1.1 1.5 5-3.5-5-3.5-1.1 1.4zM12 15h5.5v1.6H12V15z'] },
  browser: { id: 'browser', label: 'Browser', viewBox: box, mono: true, source: 'idx', paths: ['M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zm0 3.2V7h16v1.2H4zM6.2 6.2a.8.8 0 1 0 0 1.6.8.8 0 0 0 0-1.6zm2.4 0a.8.8 0 1 0 0 1.6.8.8 0 0 0 0-1.6z'] },
};

const AGENTS = new Set<string>(['claude', 'codex', 'gemini', 'antigravity', 'grok', 'cursor', 'kimi', 'opencode', 'dsh']);

/** The company mark for a CLI id. Null when the id is not one of the five CLIs. */
export function brandIconForAgent(agent: string | null | undefined): BrandIconId | null {
  if (!agent || !AGENTS.has(agent)) return null;
  return agent as BrandIconId;
}

/** Company mark for an account kind (`claude-api-key` → Claude). Generic marks stay for things that are not a CLI. */
export function brandIconForAccountKind(kind: string | undefined): BrandIconId | null {
  if (!kind) return null;
  if (kind.startsWith('antigravity')) return 'antigravity';
  if (kind.startsWith('claude')) return 'claude';
  if (kind.startsWith('gemini')) return 'gemini';
  if (kind.startsWith('grok')) return 'grok';
  if (kind.startsWith('cursor')) return 'cursor';
  if (kind.startsWith('kimi')) return 'kimi';
  if (kind.startsWith('codex')) return 'codex';
  if (kind.startsWith('opencode')) return 'opencode';
  if (kind.startsWith('dsh')) return 'dsh';
  return null;
}

export function brandIcon(id: BrandIconId): BrandIconDef {
  return BRAND_ICONS[id];
}
