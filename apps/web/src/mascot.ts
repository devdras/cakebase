/**
 * Classic smiley cupcake mascot "Cakey" — three clear layers (pleated kraft wrapper,
 * golden-brown baked sponge with face, fluffy cream icing + rainbow sprinkles).
 * Zero external assets.
 */

export const CAKEY_HERO_SVG = `<svg class="cakey-hero-svg" viewBox="0 0 160 160" width="132" height="132" role="img" aria-label="Cakey, the friendly Cakebase cupcake mascot">
	<defs>
		<linearGradient id="cb-wrapper" x1="0" y1="0" x2="0" y2="1">
			<stop offset="0%" stop-color="#f4e4d0" />
			<stop offset="55%" stop-color="#ebd2b4" />
			<stop offset="100%" stop-color="#e3c7a3" />
		</linearGradient>
		<linearGradient id="cb-sponge" x1="0" y1="0" x2="0" y2="1">
			<stop offset="0%" stop-color="#eab163" />
			<stop offset="45%" stop-color="#e5a352" />
			<stop offset="100%" stop-color="#c87e30" />
		</linearGradient>
		<linearGradient id="cb-icing" x1="0" y1="0" x2="0" y2="1">
			<stop offset="0%" stop-color="#fff7f2" />
			<stop offset="62%" stop-color="#ffe6ef" />
			<stop offset="100%" stop-color="#f5d5c8" />
		</linearGradient>
	</defs>

	<!-- Soft drop shadow -->
	<ellipse class="cakey-shadow" cx="80" cy="145" rx="42" ry="6" fill="rgba(166, 124, 78, 0.24)" />

	<!-- Layer 2: Golden-brown baked sponge dome rising above the wrapper -->
	<path d="M30 98 C24 72 40 48 80 48 C120 48 136 72 130 98 Z" fill="url(#cb-sponge)" stroke="#a86524" stroke-width="2.4" stroke-linejoin="round" />

	<!-- Subtle baked crumb highlights -->
	<ellipse cx="47" cy="72" rx="4.5" ry="2.6" fill="#f3c582" opacity="0.4" />
	<ellipse cx="115" cy="70" rx="4" ry="2.4" fill="#f3c582" opacity="0.35" />

	<!-- Cute smiley face on the golden sponge -->
	<ellipse cx="50" cy="84" rx="7" ry="3.8" fill="#e86f6f" opacity="0.42" />
	<ellipse cx="110" cy="84" rx="7" ry="3.8" fill="#e86f6f" opacity="0.42" />
	<g class="cakey-eyes">
		<circle cx="63" cy="77" r="5.6" fill="#3b2314" />
		<circle cx="61.2" cy="75" r="2" fill="#ffffff" />
		<circle cx="97" cy="77" r="5.6" fill="#3b2314" />
		<circle cx="95.2" cy="75" r="2" fill="#ffffff" />
	</g>
	<path d="M72 82.5 Q80 90 88 82.5" fill="none" stroke="#3b2314" stroke-width="3" stroke-linecap="round" />

	<!-- Layer 1: Pleated kraft/cream paper wrapper -->
	<path d="M34 95 Q80 98 126 95 L115 135 C113.5 140 106 142 80 142 C54 142 46.5 140 45 135 Z" fill="url(#cb-wrapper)" stroke="#b89060" stroke-width="2.4" stroke-linejoin="round" />

	<!-- Soft flute shading bands -->
	<g fill="#c9a275" opacity="0.18">
		<polygon points="48,96 58,97 60,139 52,138" />
		<polygon points="73,97 87,97 86,141 74,141" />
		<polygon points="102,97 112,96 108,138 100,139" />
	</g>

	<!-- Warm tan vertical pleat lines -->
	<g stroke="#c9a275" stroke-width="2.2" stroke-linecap="round" opacity="0.72">
		<line x1="46" y1="101" x2="51" y2="136" />
		<line x1="60" y1="102" x2="62" y2="138" />
		<line x1="73" y1="103" x2="74" y2="139" />
		<line x1="87" y1="103" x2="86" y2="139" />
		<line x1="100" y1="102" x2="98" y2="138" />
		<line x1="114" y1="101" x2="109" y2="136" />
	</g>

	<!-- Layer 3: Fluffy cream/pastel icing swirl draping over top of sponge -->
	<path d="M29 56 C27 41 40 30 56 29 C60 18 74 13 87 18 C85 23 91 27 98 28 C117 30 133 41 131 56 C131 63 121 65 114 60 C108 66 98 66 92 60 C86 67 74 67 68 60 C62 66 52 66 46 60 C39 65 29 63 29 56 Z" fill="url(#cb-icing)" stroke="#dfb9ab" stroke-width="2.2" stroke-linejoin="round" />

	<!-- Piped swirl folds & soft cream gloss -->
	<path d="M44 43 C54 34 74 33 88 37" fill="none" stroke="#ffffff" stroke-width="4.5" stroke-linecap="round" opacity="0.88" />
	<path d="M62 28 C70 25 80 26 87 29" fill="none" stroke="#e8c4b8" stroke-width="2.2" stroke-linecap="round" opacity="0.7" />
	<path d="M90 43 C102 41 112 43 119 48" fill="none" stroke="#e8c4b8" stroke-width="2" stroke-linecap="round" opacity="0.65" />

	<!-- Bright rainbow sprinkles -->
	<g>
		<rect x="46" y="42" width="10.5" height="4.4" rx="2.2" transform="rotate(-24 51.25 44.2)" fill="#ff5c8a" />
		<rect x="68" y="31" width="10.5" height="4.4" rx="2.2" transform="rotate(14 73.25 33.2)" fill="#ffd60a" />
		<rect x="92" y="34" width="10.5" height="4.4" rx="2.2" transform="rotate(-18 97.25 36.2)" fill="#38bdf8" />
		<rect x="108" y="45" width="10" height="4.2" rx="2.1" transform="rotate(30 113 47.1)" fill="#34d399" />
		<rect x="38" y="51" width="9.5" height="4.2" rx="2.1" transform="rotate(-34 42.75 53.1)" fill="#a78bfa" />
		<rect x="78" y="48" width="10" height="4.2" rx="2.1" transform="rotate(-10 83 50.1)" fill="#ff5c8a" />
		<rect x="57" y="51" width="9.5" height="4.1" rx="2.05" transform="rotate(24 61.75 53.05)" fill="#38bdf8" />
		<rect x="96" y="50" width="9.5" height="4.1" rx="2.05" transform="rotate(-26 100.75 52.05)" fill="#ffd60a" />
	</g>
</svg>`;

export const CAKEY_ICON_SVG = `<svg class="cakey-icon-svg" viewBox="0 0 64 64" width="32" height="32" aria-hidden="true">
	<defs>
		<linearGradient id="cb-icon-wrapper" x1="0" y1="0" x2="0" y2="1">
			<stop offset="0%" stop-color="#f4e4d0" />
			<stop offset="100%" stop-color="#e3c7a3" />
		</linearGradient>
		<linearGradient id="cb-icon-sponge" x1="0" y1="0" x2="0" y2="1">
			<stop offset="0%" stop-color="#e5a352" />
			<stop offset="100%" stop-color="#c87e30" />
		</linearGradient>
	</defs>
	<path d="M11 39 C9 28 16 19 32 19 C48 19 55 28 53 39 Z" fill="url(#cb-icon-sponge)" stroke="#a86524" stroke-width="1.6" stroke-linejoin="round" />
	<ellipse cx="19.5" cy="33.8" rx="3" ry="1.7" fill="#e86f6f" opacity="0.45" />
	<ellipse cx="44.5" cy="33.8" rx="3" ry="1.7" fill="#e86f6f" opacity="0.45" />
	<circle cx="25" cy="31" r="2.6" fill="#3b2314" />
	<circle cx="24.1" cy="30.1" r="0.95" fill="#ffffff" />
	<circle cx="39" cy="31" r="2.6" fill="#3b2314" />
	<circle cx="38.1" cy="30.1" r="0.95" fill="#ffffff" />
	<path d="M28.6 33.4 Q32 36.8 35.4 33.4" fill="none" stroke="#3b2314" stroke-width="2" stroke-linecap="round" />
	<path d="M14 38 L50 38 L45.5 54.5 C44.8 56.8 42 58 32 58 C22 58 19.2 56.8 18.5 54.5 Z" fill="url(#cb-icon-wrapper)" stroke="#b89060" stroke-width="1.8" stroke-linejoin="round" />
	<g stroke="#c9a275" stroke-width="1.5" stroke-linecap="round" opacity="0.72">
		<line x1="22" y1="41" x2="24" y2="55" />
		<line x1="32" y1="42" x2="32" y2="56" />
		<line x1="42" y1="41" x2="40" y2="55" />
	</g>
	<path d="M11 23 C10 17 15 13 22 12 C24 7.5 31 5.5 36 8 C35 10.5 38 11.5 41 12 C48 13.2 54 17.5 53 23 C53 26.2 48.5 27 45 24.5 C42 27.2 37.5 27.2 35 24.5 C32 27.5 28 27.5 25 24.5 C22 27.2 17.5 27.2 15 24.5 C12 26.8 11 26 11 23 Z" fill="#fff7f2" stroke="#dfb9ab" stroke-width="1.4" stroke-linejoin="round" />
	<rect x="19" y="16" width="5" height="2.2" rx="1.1" transform="rotate(-22 21.5 17.1)" fill="#ff5c8a" />
	<rect x="29" y="11" width="5" height="2.2" rx="1.1" transform="rotate(14 31.5 12.1)" fill="#ffd60a" />
	<rect x="39" y="14" width="5" height="2.2" rx="1.1" transform="rotate(-18 41.5 15.1)" fill="#38bdf8" />
	<rect x="42" y="20" width="4.6" height="2.1" rx="1.05" transform="rotate(28 44.3 21.05)" fill="#34d399" />
	<rect x="23" y="21" width="4.6" height="2.1" rx="1.05" transform="rotate(20 25.3 22.05)" fill="#a78bfa" />
</svg>`;

export const CAKEY_MINI_SVG = `<svg class="cakey-mini-svg" viewBox="0 0 64 64" width="24" height="24" aria-hidden="true">
	<path d="M11 39 C9 28 16 19 32 19 C48 19 55 28 53 39 Z" fill="#e5a352" stroke="#a86524" stroke-width="1.8" stroke-linejoin="round" />
	<circle cx="25" cy="31" r="2.8" fill="#3b2314" />
	<circle cx="39" cy="31" r="2.8" fill="#3b2314" />
	<path d="M28.6 33.4 Q32 36.8 35.4 33.4" fill="none" stroke="#3b2314" stroke-width="2.2" stroke-linecap="round" />
	<path d="M14 38 L50 38 L45.5 54.5 C44.8 56.8 42 58 32 58 C22 58 19.2 56.8 18.5 54.5 Z" fill="#f4e4d0" stroke="#b89060" stroke-width="2" stroke-linejoin="round" />
	<line x1="24" y1="42" x2="26" y2="55" stroke="#c9a275" stroke-width="1.8" stroke-linecap="round" opacity="0.72" />
	<line x1="40" y1="42" x2="38" y2="55" stroke="#c9a275" stroke-width="1.8" stroke-linecap="round" opacity="0.72" />
	<path d="M11 23 C10 17 15 13 22 12 C24 7.5 31 5.5 36 8 C35 10.5 38 11.5 41 12 C48 13.2 54 17.5 53 23 C53 26.2 48.5 27 45 24.5 C42 27.2 37.5 27.2 35 24.5 C32 27.5 28 27.5 25 24.5 C22 27.2 17.5 27.2 15 24.5 C12 26.8 11 26 11 23 Z" fill="#fff7f2" stroke="#dfb9ab" stroke-width="1.5" stroke-linejoin="round" />
	<rect x="20" y="16" width="5.2" height="2.4" rx="1.2" transform="rotate(-20 22.6 17.2)" fill="#ff5c8a" />
	<rect x="30" y="12" width="5.2" height="2.4" rx="1.2" transform="rotate(14 32.6 13.2)" fill="#ffd60a" />
	<rect x="40" y="16" width="5" height="2.3" rx="1.15" transform="rotate(24 42.5 17.15)" fill="#38bdf8" />
</svg>`;

export const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
	<path d="M11 39 C9 28 16 19 32 19 C48 19 55 28 53 39 Z" fill="#e5a352" stroke="#a86524" stroke-width="1.8" stroke-linejoin="round"/>
	<circle cx="25" cy="31" r="2.8" fill="#3b2314"/>
	<circle cx="24" cy="30" r="1" fill="#ffffff"/>
	<circle cx="39" cy="31" r="2.8" fill="#3b2314"/>
	<circle cx="38" cy="30" r="1" fill="#ffffff"/>
	<path d="M28.6 33.4 Q32 36.8 35.4 33.4" fill="none" stroke="#3b2314" stroke-width="2.2" stroke-linecap="round"/>
	<path d="M14 38 L50 38 L45.5 54.5 C44.8 56.8 42 58 32 58 C22 58 19.2 56.8 18.5 54.5 Z" fill="#f4e4d0" stroke="#b89060" stroke-width="2" stroke-linejoin="round"/>
	<line x1="24" y1="42" x2="26" y2="55" stroke="#c9a275" stroke-width="1.8" stroke-linecap="round" opacity="0.72"/>
	<line x1="40" y1="42" x2="38" y2="55" stroke="#c9a275" stroke-width="1.8" stroke-linecap="round" opacity="0.72"/>
	<path d="M11 23 C10 17 15 13 22 12 C24 7.5 31 5.5 36 8 C35 10.5 38 11.5 41 12 C48 13.2 54 17.5 53 23 C53 26.2 48.5 27 45 24.5 C42 27.2 37.5 27.2 35 24.5 C32 27.5 28 27.5 25 24.5 C22 27.2 17.5 27.2 15 24.5 C12 26.8 11 26 11 23 Z" fill="#fff7f2" stroke="#dfb9ab" stroke-width="1.5" stroke-linejoin="round"/>
	<rect x="20" y="16" width="5.2" height="2.4" rx="1.2" transform="rotate(-20 22.6 17.2)" fill="#ff5c8a"/>
	<rect x="30" y="12" width="5.2" height="2.4" rx="1.2" transform="rotate(14 32.6 13.2)" fill="#ffd60a"/>
	<rect x="40" y="16" width="5" height="2.3" rx="1.15" transform="rotate(24 42.5 17.15)" fill="#38bdf8"/>
</svg>`;
