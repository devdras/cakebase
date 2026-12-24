/**
 * Cute smiley cupcake mascot "Cakey" — crisp, simple geometry that reads clearly
 * from 24px (favicon/navbar) up to ~132px (hero). Zero external assets.
 */

export const CAKEY_HERO_SVG = `<svg class="cakey-hero-svg" viewBox="0 0 160 160" width="132" height="132" role="img" aria-label="Cakey, the friendly Cakebase cupcake mascot">
	<defs>
		<linearGradient id="cb-liner" x1="0" y1="0" x2="0" y2="1">
			<stop offset="0%" stop-color="#f5d08a" />
			<stop offset="60%" stop-color="#e8b66c" />
			<stop offset="100%" stop-color="#d99a4e" />
		</linearGradient>
		<linearGradient id="cb-frosting" x1="0" y1="0" x2="0" y2="1">
			<stop offset="0%" stop-color="#ff9bd4" />
			<stop offset="55%" stop-color="#ff7ac6" />
			<stop offset="100%" stop-color="#f75ab0" />
		</linearGradient>
	</defs>

	<!-- Soft drop shadow -->
	<ellipse class="cakey-shadow" cx="80" cy="144" rx="40" ry="6" fill="rgba(255, 106, 181, 0.22)" />

	<!-- Pleated trapezoidal cupcake liner -->
	<path d="M36 88 L124 88 L114 130 C112.5 136 107 139 80 139 C53 139 47.5 136 46 130 Z" fill="url(#cb-liner)" stroke="#c48337" stroke-width="2.6" stroke-linejoin="round" />

	<!-- Neat vertical pleat lines -->
	<g stroke="#c48337" stroke-width="2.2" stroke-linecap="round" opacity="0.52">
		<line x1="53" y1="97" x2="58" y2="133" />
		<line x1="70" y1="99" x2="71" y2="135" />
		<line x1="90" y1="99" x2="89" y2="135" />
		<line x1="107" y1="97" x2="102" y2="133" />
	</g>

	<!-- Fluffy swirl frosting dome with soft scalloped bottom edge -->
	<path d="M30 84 C28 58 44 40 65 36 C68 23 80 17 91 22 C89 29 96 34 103 36 C119 42 132 60 130 84 C130 94 118 97 110 91 C105 98 95 98 90 91 C85 99 75 99 70 91 C65 98 55 98 50 91 C42 97 30 94 30 84 Z" fill="url(#cb-frosting)" stroke="#e0489e" stroke-width="2.6" stroke-linejoin="round" />

	<!-- Glossy highlight -->
	<path d="M46 62 C49 49 60 41 72 39" fill="none" stroke="#ffc2e6" stroke-width="6" stroke-linecap="round" opacity="0.78" />
	<circle cx="80" cy="28" r="3" fill="#ffc2e6" opacity="0.75" />

	<!-- Colorful pill-shaped sprinkles -->
	<g>
		<rect x="50" y="47" width="11" height="4.8" rx="2.4" transform="rotate(-24 55.5 49.4)" fill="#ffd60a" />
		<rect x="76" y="38" width="11" height="4.8" rx="2.4" transform="rotate(14 81.5 40.4)" fill="#6fc3ff" />
		<rect x="97" y="43" width="11" height="4.8" rx="2.4" transform="rotate(-18 102.5 45.4)" fill="#5eead4" />
		<rect x="111" y="57" width="10" height="4.5" rx="2.25" transform="rotate(32 116 59.25)" fill="#ffffff" />
		<rect x="38" y="61" width="10" height="4.5" rx="2.25" transform="rotate(-36 43 63.25)" fill="#ff9f5a" />
	</g>

	<!-- Cute rosy blush ovals -->
	<ellipse cx="51" cy="76" rx="7.2" ry="4" fill="#ff4d9e" opacity="0.38" />
	<ellipse cx="109" cy="76" rx="7.2" ry="4" fill="#ff4d9e" opacity="0.38" />

	<!-- Simple shiny eyes with CSS blink animation -->
	<g class="cakey-eyes">
		<circle cx="64" cy="68" r="6.2" fill="#2d1626" />
		<circle cx="61.8" cy="65.6" r="2.2" fill="#ffffff" />
		<circle cx="96" cy="68" r="6.2" fill="#2d1626" />
		<circle cx="93.8" cy="65.6" r="2.2" fill="#ffffff" />
	</g>

	<!-- Sweet curved smile -->
	<path d="M72 74 Q80 83 88 74" fill="none" stroke="#2d1626" stroke-width="3.2" stroke-linecap="round" />
</svg>`;

export const CAKEY_ICON_SVG = `<svg class="cakey-icon-svg" viewBox="0 0 64 64" width="32" height="32" aria-hidden="true">
	<defs>
		<linearGradient id="cb-icon-liner" x1="0" y1="0" x2="0" y2="1">
			<stop offset="0%" stop-color="#f5d08a" />
			<stop offset="100%" stop-color="#d99a4e" />
		</linearGradient>
	</defs>
	<path d="M14 36 L50 36 L46 53 C45.2 56 42.5 57.5 32 57.5 C21.5 57.5 18.8 56 18 53 Z" fill="url(#cb-icon-liner)" stroke="#c48337" stroke-width="2" stroke-linejoin="round" />
	<g stroke="#c48337" stroke-width="1.6" stroke-linecap="round" opacity="0.5">
		<line x1="23" y1="40" x2="25" y2="54" />
		<line x1="32" y1="41" x2="32" y2="55" />
		<line x1="41" y1="40" x2="39" y2="54" />
	</g>
	<path d="M11 34 C10 23 17 16 26 14 C27.5 8.5 33 6 37.5 8.2 C36.5 11.2 39.5 13 42.5 14 C49 16.5 54 24 53 34 C53 38.5 48 40 44.5 37.2 C42 40.2 37.5 40.2 35.5 37.2 C33.5 40.5 29.5 40.5 27.5 37.2 C25.5 40.2 21.5 40.2 19 37.2 C15.5 40 11 38.5 11 34 Z" fill="#ff7ac6" stroke="#e0489e" stroke-width="1.6" stroke-linejoin="round" />
	<path d="M18 24 C19.5 19.2 23.8 16.2 28.5 15.6" fill="none" stroke="#ffc2e6" stroke-width="2.6" stroke-linecap="round" opacity="0.82" />
	<rect x="21" y="18.2" width="5.2" height="2.4" rx="1.2" transform="rotate(-22 23.6 19.4)" fill="#ffd60a" />
	<rect x="33" y="14.5" width="5.2" height="2.4" rx="1.2" transform="rotate(14 35.6 15.7)" fill="#5eead4" />
	<rect x="41" y="20" width="4.8" height="2.2" rx="1.1" transform="rotate(28 43.4 21.1)" fill="#ffffff" />
	<ellipse cx="19.5" cy="30.8" rx="3.2" ry="1.8" fill="#ff4d9e" opacity="0.42" />
	<ellipse cx="44.5" cy="30.8" rx="3.2" ry="1.8" fill="#ff4d9e" opacity="0.42" />
	<circle cx="25.2" cy="27.2" r="2.8" fill="#2d1626" />
	<circle cx="24.2" cy="26.1" r="1" fill="#ffffff" />
	<circle cx="38.8" cy="27.2" r="2.8" fill="#2d1626" />
	<circle cx="37.8" cy="26.1" r="1" fill="#ffffff" />
	<path d="M28.5 30.2 Q32 34 35.5 30.2" fill="none" stroke="#2d1626" stroke-width="2" stroke-linecap="round" />
</svg>`;

export const CAKEY_MINI_SVG = `<svg class="cakey-mini-svg" viewBox="0 0 64 64" width="24" height="24" aria-hidden="true">
	<path d="M14 36 L50 36 L46 53 C45.2 56 42.5 57.5 32 57.5 C21.5 57.5 18.8 56 18 53 Z" fill="#f5d08a" stroke="#c48337" stroke-width="2.4" stroke-linejoin="round" />
	<line x1="25" y1="41" x2="27" y2="54" stroke="#c48337" stroke-width="1.8" stroke-linecap="round" opacity="0.55" />
	<line x1="39" y1="41" x2="37" y2="54" stroke="#c48337" stroke-width="1.8" stroke-linecap="round" opacity="0.55" />
	<path d="M11 34 C10 23 17 16 26 14 C27.5 8.5 33 6 37.5 8.2 C36.5 11.2 39.5 13 42.5 14 C49 16.5 54 24 53 34 C53 38.5 48 40 44.5 37.2 C42 40.2 37.5 40.2 35.5 37.2 C33.5 40.5 29.5 40.5 27.5 37.2 C25.5 40.2 21.5 40.2 19 37.2 C15.5 40 11 38.5 11 34 Z" fill="#ff7ac6" />
	<rect x="23" y="17.5" width="5.5" height="2.6" rx="1.3" transform="rotate(-20 25.75 18.8)" fill="#ffd60a" />
	<rect x="35" y="15.5" width="5.5" height="2.6" rx="1.3" transform="rotate(18 37.75 16.8)" fill="#5eead4" />
	<circle cx="25.2" cy="27.2" r="2.9" fill="#2d1626" />
	<circle cx="38.8" cy="27.2" r="2.9" fill="#2d1626" />
	<path d="M28.5 30.2 Q32 34 35.5 30.2" fill="none" stroke="#2d1626" stroke-width="2.2" stroke-linecap="round" />
</svg>`;

export const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
	<path d="M14 36 L50 36 L46 53 C45.2 56 42.5 57.5 32 57.5 C21.5 57.5 18.8 56 18 53 Z" fill="#f5d08a" stroke="#c48337" stroke-width="2.4" stroke-linejoin="round"/>
	<line x1="25" y1="41" x2="27" y2="54" stroke="#c48337" stroke-width="1.8" stroke-linecap="round" opacity="0.55"/>
	<line x1="39" y1="41" x2="37" y2="54" stroke="#c48337" stroke-width="1.8" stroke-linecap="round" opacity="0.55"/>
	<path d="M11 34 C10 23 17 16 26 14 C27.5 8.5 33 6 37.5 8.2 C36.5 11.2 39.5 13 42.5 14 C49 16.5 54 24 53 34 C53 38.5 48 40 44.5 37.2 C42 40.2 37.5 40.2 35.5 37.2 C33.5 40.5 29.5 40.5 27.5 37.2 C25.5 40.2 21.5 40.2 19 37.2 C15.5 40 11 38.5 11 34 Z" fill="#ff7ac6"/>
	<rect x="22" y="17.5" width="5.5" height="2.6" rx="1.3" transform="rotate(-20 24.75 18.8)" fill="#ffd60a"/>
	<rect x="35" y="15.5" width="5.5" height="2.6" rx="1.3" transform="rotate(18 37.75 16.8)" fill="#5eead4"/>
	<circle cx="25.2" cy="27.2" r="2.9" fill="#2d1626"/>
	<circle cx="24.2" cy="26.1" r="1" fill="#ffffff"/>
	<circle cx="38.8" cy="27.2" r="2.9" fill="#2d1626"/>
	<circle cx="37.8" cy="26.1" r="1" fill="#ffffff"/>
	<path d="M28.5 30.2 Q32 34 35.5 30.2" fill="none" stroke="#2d1626" stroke-width="2.2" stroke-linecap="round"/>
</svg>`;
