/**
 * Cute smiley cake mascot "Cakey" — inspired by Gleam's Lucy × Bun's playful dumpling personality.
 * Zero external assets; pure crisp inline SVG with specular highlights, frosting drips, cherry,
 * blush ovals, smiling mouth, and floating pastel sparkles.
 */

export const CAKEY_HERO_SVG = `<svg class="cakey-hero-svg" viewBox="0 0 240 220" width="240" height="220" role="img" aria-label="Cakey, the friendly Cakebase mascot">
	<defs>
		<linearGradient id="cb-sponge" x1="0" y1="0" x2="0" y2="1">
			<stop offset="0%" stop-color="#fff0b3" />
			<stop offset="55%" stop-color="#ffe599" />
			<stop offset="100%" stop-color="#f59e0b" />
		</linearGradient>
		<linearGradient id="cb-frosting" x1="0" y1="0" x2="0" y2="1">
			<stop offset="0%" stop-color="#ffaff3" />
			<stop offset="52%" stop-color="#ff7ac6" />
			<stop offset="100%" stop-color="#f44fa3" />
		</linearGradient>
		<linearGradient id="cb-cherry" x1="0" y1="0" x2="1" y2="1">
			<stop offset="0%" stop-color="#ff7d9e" />
			<stop offset="55%" stop-color="#ff3b6f" />
			<stop offset="100%" stop-color="#d61f54" />
		</linearGradient>
		<linearGradient id="cb-cream" x1="0" y1="0" x2="0" y2="1">
			<stop offset="0%" stop-color="#ffffff" />
			<stop offset="100%" stop-color="#fff1e6" />
		</linearGradient>
		<filter id="cb-soft-glow" x="-20%" y="-20%" width="140%" height="140%">
			<feGaussianBlur stdDeviation="6" result="blur" />
			<feMerge>
				<feMergeNode in="blur" />
				<feMergeNode in="SourceGraphic" />
			</feMerge>
		</filter>
	</defs>

	<!-- Ambient pastel sparkles -->
	<g class="cakey-sparkles">
		<path class="sparkle s1" d="M36 62 L39 70 L47 73 L39 76 L36 84 L33 76 L25 73 L33 70 Z" fill="#ffd60a" />
		<path class="sparkle s2" d="M204 54 L206.5 60.5 L213 63 L206.5 65.5 L204 72 L201.5 65.5 L195 63 L201.5 60.5 Z" fill="#5eead4" />
		<path class="sparkle s3" d="M196 122 L198 127 L203 129 L198 131 L196 136 L194 131 L189 129 L194 127 Z" fill="#ff9f5a" />
		<circle class="sparkle s2" cx="46" cy="126" r="4.2" fill="#ffaff3" opacity="0.9" />
		<circle class="sparkle s1" cx="182" cy="36" r="3.4" fill="#ffd60a" opacity="0.95" />
		<circle class="sparkle s3" cx="62" cy="36" r="3" fill="#5eead4" opacity="0.9" />
	</g>

	<!-- Soft shadow -->
	<ellipse class="cakey-shadow" cx="120" cy="196" rx="76" ry="12" fill="rgba(255, 106, 181, 0.24)" />

	<!-- Tiny cute porcelain plate rim -->
	<ellipse cx="120" cy="186" rx="84" ry="13" fill="#fff7ed" opacity="0.16" stroke="#ffaff3" stroke-width="2" />

	<!-- Two-layer golden sponge cake body -->
	<path d="M52 108 C52 92 78 82 120 82 C162 82 188 92 188 108 L188 158 C188 176 164 186 120 186 C76 186 52 176 52 158 Z" fill="url(#cb-sponge)" stroke="#d97706" stroke-width="3.2" stroke-linejoin="round" />

	<!-- Soft buttercream filling band -->
	<path d="M53 142 Q76 150 96 144 Q118 138 140 145 Q164 152 187 142 L187 156 Q164 166 140 159 Q118 152 96 158 Q76 164 53 156 Z" fill="#fff7ed" opacity="0.95" />
	<path d="M55 157 Q78 164 98 159 Q120 153 142 160 Q164 166 185 157" fill="none" stroke="#f59e0b" stroke-width="2" opacity="0.35" />

	<!-- Lower layer subtle highlight -->
	<path d="M62 167 C78 176 102 180 120 180" fill="none" stroke="#fef3c7" stroke-width="3.5" stroke-linecap="round" opacity="0.65" />

	<!-- Glossy wavy strawberry-pink frosting drip -->
	<path d="M49 108 C49 78 78 62 120 62 C162 62 191 78 191 108 C191 118 184 126 177 124 C170 122 168 134 159 135 C150 136 147 119 138 119 C129 119 126 138 116 138 C106 138 103 118 93 118 C83 118 79 133 70 131 C61 129 61 118 55 118 C51 118 49 114 49 108 Z" fill="url(#cb-frosting)" stroke="#db2777" stroke-width="3" stroke-linejoin="round" />

	<!-- Frosting glossy highlight arc -->
	<path d="M66 90 C78 75 99 69 119 69 C130 69 141 71 150 75" fill="none" stroke="#ffe4f7" stroke-width="5.5" stroke-linecap="round" opacity="0.72" />
	<circle cx="163" cy="83" r="3.5" fill="#ffe4f7" opacity="0.72" />

	<!-- Cute sprinkles on the frosting -->
	<g stroke-linecap="round" stroke-width="4.2">
		<line x1="78" y1="92" x2="86" y2="96" stroke="#ffd60a" />
		<line x1="152" y1="94" x2="160" y2="90" stroke="#5eead4" />
		<line x1="104" y1="81" x2="112" y2="79" stroke="#fff7ed" />
		<line x1="138" y1="84" x2="144" y2="89" stroke="#ff9f5a" />
		<line x1="72" y1="108" x2="77" y2="104" stroke="#5eead4" />
		<line x1="169" y1="107" x2="174" y2="112" stroke="#ffd60a" />
	</g>

	<!-- Plump whipped-cream swirl -->
	<path d="M92 67 C88 55 101 47 110 51 C111 40 129 38 133 49 C143 46 153 56 148 67 C139 73 101 73 92 67 Z" fill="url(#cb-cream)" stroke="#f4d4be" stroke-width="2.4" stroke-linejoin="round" />

	<!-- Glossy cherry on top with tiny leaf -->
	<path d="M126 36 C135 23 148 21 155 28 C146 35 135 39 126 36 Z" fill="#5eead4" stroke="#0f766e" stroke-width="2" stroke-linejoin="round" />
	<path d="M120 34 C122 24 128 19 135 18" fill="none" stroke="#14b8a6" stroke-width="2.8" stroke-linecap="round" />
	<circle cx="120" cy="40" r="14.5" fill="url(#cb-cherry)" stroke="#9f1239" stroke-width="2.6" />
	<ellipse cx="114.5" cy="34.5" rx="4.6" ry="2.8" transform="rotate(-30 114.5 34.5)" fill="#ffd6e3" opacity="0.92" />

	<!-- Rosy blush ovals -->
	<ellipse cx="79" cy="149" rx="10.5" ry="5.6" fill="#ff6ab5" opacity="0.46" />
	<ellipse cx="161" cy="149" rx="10.5" ry="5.6" fill="#ff6ab5" opacity="0.46" />

	<!-- Kawaii shiny eyes with CSS blink animation -->
	<g class="cakey-eyes">
		<g class="cakey-eye-left">
			<circle cx="96" cy="138" r="8.5" fill="#1e131a" />
			<circle cx="93" cy="134.5" r="3" fill="#ffffff" />
			<circle cx="99.5" cy="141" r="1.4" fill="#ffe4f7" opacity="0.85" />
		</g>
		<g class="cakey-eye-right">
			<circle cx="144" cy="138" r="8.5" fill="#1e131a" />
			<circle cx="141" cy="134.5" r="3" fill="#ffffff" />
			<circle cx="147.5" cy="141" r="1.4" fill="#ffe4f7" opacity="0.85" />
		</g>
	</g>

	<!-- Happy smiling mouth -->
	<path d="M107 148 Q120 162 133 148" fill="none" stroke="#1e131a" stroke-width="4" stroke-linecap="round" />
</svg>`;

export const CAKEY_ICON_SVG = `<svg class="cakey-icon-svg" viewBox="0 0 64 64" width="32" height="32" aria-hidden="true">
	<ellipse cx="32" cy="56" rx="22" ry="4" fill="rgba(255,106,181,0.22)" />
	<rect x="10" y="29" width="44" height="24" rx="10" fill="#ffe599" stroke="#d97706" stroke-width="2.2" />
	<rect x="11" y="39" width="42" height="5" rx="2.5" fill="#fff7ed" opacity="0.92" />
	<path d="M10 31c0-8 7-13 22-13s22 5 22 13c0 4-2.8 5.5-5 3.6-2-1.7-3.8 5.4-7.8 5.4-4 0-4.2-6-9.2-6s-4.5 5-8.5 5c-4 0-4.5-4.5-6.8-4.5-2.2 0-6.7 1.8-6.7-3.5z" fill="#ff7ac6" stroke="#db2777" stroke-width="1.5" />
	<path d="M16 25c4-3.5 11-5 16-5" fill="none" stroke="#ffd1ec" stroke-width="2.5" stroke-linecap="round" opacity="0.85" />
	<ellipse cx="32" cy="17" rx="8" ry="4.5" fill="#fff7ed" />
	<circle cx="32" cy="11" r="5.5" fill="#ff3b6f" />
	<circle cx="30" cy="9.2" r="1.6" fill="#ffd6e3" />
	<path d="M35 8c3-3 6-3 7.5-1-1.8 2.2-4.8 2.6-7.5 1z" fill="#5eead4" />
	<circle cx="24" cy="40.5" r="2.7" fill="#1e131a" />
	<circle cx="23.1" cy="39.5" r="1" fill="#ffffff" />
	<circle cx="40" cy="40.5" r="2.7" fill="#1e131a" />
	<circle cx="39.1" cy="39.5" r="1" fill="#ffffff" />
	<ellipse cx="18.5" cy="44" rx="3.2" ry="1.8" fill="#ff6ab5" opacity="0.52" />
	<ellipse cx="45.5" cy="44" rx="3.2" ry="1.8" fill="#ff6ab5" opacity="0.52" />
	<path d="M28 45.2c2.2 2.4 5.8 2.4 8 0" fill="none" stroke="#1e131a" stroke-width="2.2" stroke-linecap="round" />
</svg>`;

export const CAKEY_MINI_SVG = `<svg class="cakey-mini-svg" viewBox="0 0 64 64" width="24" height="24" aria-hidden="true">
	<rect x="10" y="29" width="44" height="24" rx="10" fill="#ffe599" stroke="#d97706" stroke-width="2.5" />
	<rect x="11" y="39" width="42" height="5" rx="2.5" fill="#fff7ed" opacity="0.92" />
	<path d="M10 31c0-8 7-13 22-13s22 5 22 13c0 4-2.8 5.5-5 3.6-2-1.7-3.8 5.4-7.8 5.4-4 0-4.2-6-9.2-6s-4.5 5-8.5 5c-4 0-4.5-4.5-6.8-4.5-2.2 0-6.7 1.8-6.7-3.5z" fill="#ff7ac6" />
	<circle cx="32" cy="12" r="5.5" fill="#ff3b6f" />
	<circle cx="24" cy="40.5" r="2.6" fill="#1e131a" />
	<circle cx="40" cy="40.5" r="2.6" fill="#1e131a" />
	<path d="M28 45.2c2.2 2.4 5.8 2.4 8 0" fill="none" stroke="#1e131a" stroke-width="2.4" stroke-linecap="round" />
</svg>`;

export const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
	<rect x="10" y="29" width="44" height="24" rx="10" fill="#ffe599" stroke="#d97706" stroke-width="2.5"/>
	<rect x="11" y="39" width="42" height="5" rx="2.5" fill="#fff7ed" opacity="0.92"/>
	<path d="M10 31c0-8 7-13 22-13s22 5 22 13c0 4-2.8 5.5-5 3.6-2-1.7-3.8 5.4-7.8 5.4-4 0-4.2-6-9.2-6s-4.5 5-8.5 5c-4 0-4.5-4.5-6.8-4.5-2.2 0-6.7 1.8-6.7-3.5z" fill="#ff7ac6"/>
	<ellipse cx="32" cy="17" rx="8" ry="4.5" fill="#fff7ed"/>
	<circle cx="32" cy="11" r="5.5" fill="#ff3b6f"/>
	<path d="M35 8c3-3 6-3 7.5-1-1.8 2.2-4.8 2.6-7.5 1z" fill="#5eead4"/>
	<circle cx="24" cy="40.5" r="2.8" fill="#1e131a"/>
	<circle cx="23" cy="39.5" r="1" fill="#ffffff"/>
	<circle cx="40" cy="40.5" r="2.8" fill="#1e131a"/>
	<circle cx="39" cy="39.5" r="1" fill="#ffffff"/>
	<ellipse cx="18.5" cy="44" rx="3.2" ry="1.8" fill="#ff6ab5" opacity="0.52"/>
	<ellipse cx="45.5" cy="44" rx="3.2" ry="1.8" fill="#ff6ab5" opacity="0.52"/>
	<path d="M28 45.2c2.2 2.4 5.8 2.4 8 0" fill="none" stroke="#1e131a" stroke-width="2.3" stroke-linecap="round"/>
</svg>`;
