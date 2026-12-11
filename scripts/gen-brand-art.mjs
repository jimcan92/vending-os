// Generates static/brand/reef.svg and static/ads/*.svg (Moalboal reef style):
// portrait 1080x1920 ads (<name>.svg) and 16:9 landscape 1920x1080 versions (<name>-landscape.svg).
// Usage: node gen-art.mjs <repo root>
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2];
const C = {
	deepest: '#06222F',
	deep: '#0A3B52',
	mid: '#12708C',
	aqua: '#37B5CE',
	aquaLight: '#8FE0E8',
	sand: '#F4E3C6',
	gold: '#FFB44A',
	coral: '#E4572E',
	white: '#FFFFFF',
	shell: '#3D7A4C',
	shellRim: '#2B5E3A',
	plate: '#5E9B63',
	skin: '#8DBF8F',
	skinDark: '#6FA374',
	grass1: '#2B8A72',
	grass2: '#3DA585',
	silver: '#D9E8EE',
	silverBack: '#7FA3B4'
};
// Canvas size of the document being built (portrait by default; landscape() switches it).
let W = 1080;
let H = 1920;
const r1 = (n) => Math.round(n * 10) / 10;

function hex(cx, cy, r) {
	const pts = [];
	for (let i = 0; i < 6; i++) {
		const a = (Math.PI / 3) * i + Math.PI / 6;
		pts.push(`${r1(cx + r * Math.cos(a))},${r1(cy + r * Math.sin(a))}`);
	}
	return `<polygon points="${pts.join(' ')}"/>`;
}

const defs = `
<linearGradient id="water" x1="0" y1="0" x2="0" y2="1">
  <stop offset="0" stop-color="${C.aqua}"/>
  <stop offset="0.22" stop-color="#2296B2"/>
  <stop offset="0.45" stop-color="${C.mid}"/>
  <stop offset="0.78" stop-color="${C.deep}"/>
  <stop offset="1" stop-color="#083247"/>
</linearGradient>
<linearGradient id="beam" x1="0" y1="0" x2="0" y2="1">
  <stop offset="0" stop-color="#FFFFFF" stop-opacity="0.22"/>
  <stop offset="1" stop-color="#FFFFFF" stop-opacity="0"/>
</linearGradient>
<symbol id="sardine" viewBox="0 0 64 22" overflow="visible">
  <path d="M60 11 L74 3 L70 11 L74 19 Z" fill="${C.silverBack}"/>
  <path d="M2 11 C12 2 40 1 62 11 C40 21 12 20 2 11 Z" fill="${C.silver}"/>
  <path d="M6 9 C18 4 40 4 58 9" stroke="${C.silverBack}" stroke-width="3.5" fill="none" stroke-linecap="round"/>
  <circle cx="10" cy="10" r="2.2" fill="${C.deep}"/>
</symbol>
<symbol id="bubble" viewBox="-10 -10 20 20" overflow="visible">
  <circle r="9" fill="#FFFFFF" fill-opacity="0.08" stroke="#FFFFFF" stroke-opacity="0.45" stroke-width="2"/>
  <circle cx="-3" cy="-3" r="2.2" fill="#FFFFFF" fill-opacity="0.55"/>
</symbol>`;

function water() {
	return `<rect width="${W}" height="${H}" fill="url(#water)"/>`;
}

function beams() {
	const b = [
		[120, 230, 60, 520],
		[300, 380, 330, 900],
		[470, 540, 620, 760],
		[650, 700, 900, 1250]
	];
	const polys = b
		.map(
			([x0, x1, x2, y]) =>
				`<polygon points="${x0},0 ${x1},0 ${x2 + (x1 - x0) * 1.8},${y} ${x2},${y}"/>`
		)
		.join('');
	const ripples = [40, 78, 112]
		.map(
			(y, i) =>
				`<path d="M${-40 + i * 60} ${y} q60 -16 120 0 t120 0 t120 0 t120 0 t120 0 t120 0 t120 0 t120 0 t120 0 t120 0" fill="none" stroke="#FFFFFF" stroke-opacity="${0.16 - i * 0.04}" stroke-width="5" stroke-linecap="round"/>`
		)
		.join('');
	return `<g fill="url(#beam)">${polys}</g>${ripples}`;
}

function turtle(x, y, s = 1, rot = -6) {
	const plates = [
		hex(-62, 0, 34),
		hex(2, 0, 36),
		hex(66, 0, 30),
		hex(-40, -56, 30),
		hex(26, -58, 30),
		hex(-40, 56, 30),
		hex(26, 58, 30)
	].join('');
	return `<g transform="translate(${x} ${y}) rotate(${rot}) scale(${s})">
  <path d="M-80 -58 C-70 -160 30 -230 150 -238 C90 -196 30 -140 -20 -62 Z" fill="${C.skin}"/>
  <path d="M-80 58 C-68 140 10 196 110 210 C60 170 14 122 -20 62 Z" fill="${C.skinDark}"/>
  <path d="M120 -48 C160 -86 210 -86 236 -66 C204 -46 170 -36 136 -26 Z" fill="${C.skinDark}"/>
  <path d="M120 48 C160 86 210 86 236 66 C204 46 170 36 136 26 Z" fill="${C.skin}"/>
  <path d="M150 -12 L196 0 L150 12 Z" fill="${C.skinDark}"/>
  <ellipse cx="-150" cy="2" rx="46" ry="32" fill="${C.skin}"/>
  <ellipse cx="-198" cy="0" rx="54" ry="40" fill="${C.skin}"/>
  <circle cx="-222" cy="-12" r="8" fill="${C.deepest}"/>
  <circle cx="-225" cy="-15" r="2.6" fill="#FFFFFF"/>
  <path d="M-246 12 Q-232 20 -214 16" stroke="${C.skinDark}" stroke-width="4" fill="none" stroke-linecap="round"/>
  <circle cx="-190" cy="-22" r="6" fill="${C.skinDark}"/><circle cx="-176" cy="12" r="5" fill="${C.skinDark}"/>
  <circle cx="40" cy="-170" r="8" fill="${C.skinDark}"/><circle cx="-10" cy="-120" r="7" fill="${C.skinDark}"/>
  <ellipse cx="0" cy="0" rx="158" ry="112" fill="${C.shellRim}"/>
  <ellipse cx="0" cy="-4" rx="146" ry="100" fill="${C.shell}"/>
  <g fill="${C.plate}" stroke="${C.shellRim}" stroke-width="7" stroke-linejoin="round">${plates}</g>
  <path d="M-110 -60 C-60 -96 60 -100 118 -58" stroke="#FFFFFF" stroke-opacity="0.18" stroke-width="10" fill="none" stroke-linecap="round"/>
</g>`;
}

function sardines(x, y, s = 1) {
	// A loose arc of fish swimming left.
	const fish = [];
	for (let i = 0; i < 17; i++) {
		const t = i / 16;
		const fx = x + 30 + t * 420 + Math.sin(i * 2.1) * 26;
		const fy = y + Math.sin(t * Math.PI) * -120 + Math.cos(i * 1.7) * 34 + (i % 3) * 22;
		const fs = (0.85 + ((i * 7) % 5) * 0.07) * s;
		fish.push(
			`<use href="#sardine" x="${r1(fx)}" y="${r1(fy)}" width="${r1(64 * fs)}" height="${r1(22 * fs)}" opacity="${r1(0.75 + ((i * 3) % 4) * 0.08)}"/>`
		);
	}
	return `<g>${fish.join('')}</g>`;
}

function bubbles(list) {
	return list
		.map(([x, y, r]) => `<use href="#bubble" x="${x - r}" y="${y - r}" width="${r * 2}" height="${r * 2}"/>`)
		.join('');
}

function grassBlade(x, base, h, lean, color, w = 18) {
	return `<path d="M${x} ${base} C${x + lean * 0.3} ${base - h * 0.4} ${x - lean * 0.4} ${base - h * 0.7} ${x + lean} ${base - h}" stroke="${color}" stroke-width="${w}" fill="none" stroke-linecap="round"/>`;
}

function seabed(opts = {}) {
	const floorY = opts.floorY ?? 1790;
	const hills = `<path d="M0 ${floorY - 220} C160 ${floorY - 300} 300 ${floorY - 250} 420 ${floorY - 210} C560 ${floorY - 330} 760 ${floorY - 300} 880 ${floorY - 240} C960 ${floorY - 270} 1040 ${floorY - 280} 1080 ${floorY - 260} L1080 ${H} L0 ${H} Z" fill="#0B4660" opacity="0.8"/>`;
	const sand = `<path d="M0 ${floorY} C200 ${floorY - 40} 400 ${floorY + 30} 600 ${floorY} C800 ${floorY - 30} 950 ${floorY + 10} 1080 ${floorY - 10} L1080 ${H} L0 ${H} Z" fill="#C9BB9C" opacity="0.9"/>`;
	const grass = [];
	const blades = [
		[40, 260, 40, C.grass1],
		[70, 320, -30, C.grass2],
		[100, 230, 50, C.grass1],
		[860, 300, -40, C.grass2],
		[890, 380, 30, C.grass1],
		[925, 250, -20, C.grass2],
		[960, 330, 40, C.grass1],
		[1000, 280, -30, C.grass2],
		[1040, 360, 20, C.grass1],
		[470, 200, 30, C.grass1],
		[500, 250, -25, C.grass2],
		[530, 190, 35, C.grass1]
	];
	for (const [x, h, lean, color] of blades) grass.push(grassBlade(x, floorY + 30, h, lean, color));
	// Soft coral: rounded branching strokes.
	const softCoral = (x, y, s, color) =>
		`<g transform="translate(${x} ${y}) scale(${s})" stroke="${color}" stroke-width="26" stroke-linecap="round" fill="none">
      <path d="M0 0 C0 -60 -10 -110 -50 -150"/><path d="M0 -40 C20 -90 50 -120 60 -170"/><path d="M-6 -90 C-30 -110 -70 -110 -96 -100"/><path d="M30 -100 C60 -110 90 -100 100 -80"/>
      <circle cx="-50" cy="-150" r="18" fill="${color}" stroke="none"/><circle cx="60" cy="-170" r="18" fill="${color}" stroke="none"/><circle cx="-96" cy="-100" r="16" fill="${color}" stroke="none"/><circle cx="100" cy="-80" r="16" fill="${color}" stroke="none"/>
    </g>`;
	// Sea fan: a fan of thin strokes.
	const fan = (x, y, s, color) => {
		const lines = [];
		for (let i = -5; i <= 5; i++) {
			const a = (i / 5) * 0.9;
			lines.push(
				`<path d="M0 0 Q${r1(Math.sin(a) * 60)} ${r1(-Math.cos(a) * 90)} ${r1(Math.sin(a) * 150)} ${r1(-Math.cos(a) * 170)}"/>`
			);
		}
		return `<g transform="translate(${x} ${y}) scale(${s})" stroke="${color}" stroke-width="9" stroke-linecap="round" fill="none" opacity="0.85">${lines.join('')}<path d="M-120 -110 Q0 -200 120 -110" stroke-width="7"/></g>`;
	};
	const brain = (x, y, rx, color) =>
		`<g transform="translate(${x} ${y})"><path d="M${-rx} 0 A${rx} ${rx * 0.75} 0 0 1 ${rx} 0 Z" fill="${color}"/><path d="M${-rx * 0.6} -10 q${rx * 0.3} -30 ${rx * 0.6} 0 t${rx * 0.6} 0" stroke="#FFFFFF" stroke-opacity="0.25" stroke-width="7" fill="none" stroke-linecap="round"/></g>`;
	const corals = [
		softCoral(180, floorY + 10, 1, C.coral),
		fan(330, floorY + 10, 1, C.gold),
		brain(640, floorY + 20, 90, '#F08A64'),
		softCoral(760, floorY + 20, 0.8, '#F07B56'),
		fan(1010, floorY - 10, 0.8, C.gold),
		brain(60, floorY + 40, 70, C.gold)
	];
	return `${hills}<g opacity="0.95">${grass.join('')}</g>${sand}<g opacity="0.92">${corals.join('')}</g>`;
}

/** Landscape seabed: the portrait seabed plus its mirror image to the right of it. */
function seabedWide(floorY) {
	const one = seabed({ floorY });
	return `${one}<g transform="translate(2160 0) scale(-1 1)">${one}</g>`;
}

/** Light beams across a landscape canvas. */
function beamsWide() {
	return `${beams()}<g transform="translate(1920 0) scale(-1 1)">${beams()}</g>`;
}

function svgDoc(body, extraDefs = '', style = '') {
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" preserveAspectRatio="xMidYMid slice">
<defs>${defs}${extraDefs}${style ? `<style>${style}</style>` : ''}</defs>
${body}
</svg>
`;
}

// ---------- Background ----------
const reef = svgDoc(
	[
		water(),
		beams(),
		sardines(110, 520),
		turtle(700, 900, 1),
		bubbles([
			[440, 860, 12],
			[420, 800, 8],
			[452, 744, 15],
			[430, 670, 9],
			[930, 520, 11],
			[960, 470, 7],
			[150, 1180, 10],
			[176, 1120, 14],
			[820, 1420, 9]
		]),
		seabed()
	].join('\n')
);
writeFileSync(join(root, 'static/brand/reef.svg'), reef);

// ---------- Ads ----------
const fontDir = join(root, 'node_modules/@fontsource-variable/nunito/files');
const font = (f) => readFileSync(join(fontDir, f)).toString('base64');
const fontCss = `@font-face{font-family:'AdNunito';font-weight:200 1000;src:url(data:font/woff2;base64,${font('nunito-latin-wght-normal.woff2')}) format('woff2');unicode-range:U+0000-00FF,U+2000-206F;}
@font-face{font-family:'AdNunito';font-weight:200 1000;src:url(data:font/woff2;base64,${font('nunito-latin-ext-wght-normal.woff2')}) format('woff2');unicode-range:U+0100-02BA,U+20A0-20C0;}
text{font-family:'AdNunito','Nunito','Noto Sans',sans-serif;}
.h{font-weight:900;fill:#FFFFFF;}
.s{font-weight:700;fill:${C.aquaLight};}
.g{font-weight:900;fill:${C.gold};}`;
const logo = readFileSync(join(root, 'static/brand/logo.webp')).toString('base64');
const logoBadge = (cx = 540, y = 120, size = 300) => {
	// Same outer box as before; the logo sits at 78% of it so the rounded
	// corners never clip the wordmark (matches BrandBadge.svelte).
	const box = size + 44;
	const img = Math.round(box * 0.78);
	const x0 = cx - box / 2;
	const y0 = y - 22;
	return `<g><rect x="${x0}" y="${y0}" width="${box}" height="${box}" rx="${Math.round(box * 0.22)}" fill="#FFFFFF"/>
  <image href="data:image/webp;base64,${logo}" x="${cx - img / 2}" y="${y0 + (box - img) / 2}" width="${img}" height="${img}" preserveAspectRatio="xMidYMid meet"/></g>`;
};
// Dark band so ad text is always readable over the water.
const textPanel = (y, h) =>
	`<rect x="60" y="${y}" width="960" height="${h}" rx="64" fill="${C.deep}" opacity="0.82"/>`;
const adText = (lines, x = 540) =>
	lines
		.map(([cls, size, y, text]) => `<text class="${cls}" x="${x}" y="${y}" font-size="${size}" text-anchor="middle">${text}</text>`)
		.join('');

/**
 * 16:9 landscape version of an ad: logo top-left, the portrait ad's art (scaled) on the left,
 * the copy in a panel on the right. `art` is drawn in portrait coordinates (centre ≈ 550,825).
 * Everything important stays above the bottom 120 px (the kiosk's "Tap anywhere" bar).
 */
function landscapeAd({ ambient = '', art, head, gold, sub }) {
	const pw = W, ph = H;
	W = 1920;
	H = 1080;
	try {
		const k = 0.74;
		const doc = svgDoc(
			[
				water(),
				beamsWide(),
				ambient,
				seabedWide(1000),
				`<g transform="translate(${r1(560 - 550 * k)} ${r1(560 - 825 * k)}) scale(${k})">${art}</g>`,
				logoBadge(172, 60, 180),
				`<rect x="1020" y="230" width="840" height="620" rx="64" fill="${C.deep}" opacity="0.82"/>`,
				adText(
					[
						['h', 104, 380, head[0]],
						['h', 104, 490, head[1]],
						['g', 76, 620, gold],
						['s', 42, 720, sub]
					],
					1440
				)
			].join('\n'),
			'',
			fontCss
		);
		return doc;
	} finally {
		W = pw;
		H = ph;
	}
}

const can = (x, y, s, body, label) => `<g transform="translate(${x} ${y}) scale(${s})">
  <ellipse cx="0" cy="300" rx="120" ry="26" fill="${C.deepest}" opacity="0.35"/>
  <rect x="-110" y="-200" width="220" height="490" rx="44" fill="${body}"/>
  <rect x="-110" y="-200" width="220" height="70" rx="34" fill="#E8F4F7"/>
  <ellipse cx="0" cy="-196" rx="100" ry="20" fill="#C9DDE5"/>
  <rect x="-26" y="-206" width="52" height="16" rx="8" fill="#9DB8C4"/>
  <path d="M-110 60 q55 -40 110 0 t110 0 v80 q-55 -40 -110 0 t-110 0 Z" fill="${label}"/>
  <rect x="-80" y="-110" width="26" height="340" rx="13" fill="#FFFFFF" opacity="0.3"/>
  <g fill="#FFFFFF" opacity="0.85"><circle cx="50" cy="-60" r="8"/><circle cx="72" cy="0" r="6"/><circle cx="40" cy="190" r="7"/><circle cx="-30" cy="230" r="6"/><circle cx="70" cy="120" r="5"/></g>
</g>`;
const bottle = (x, y, s) => `<g transform="translate(${x} ${y}) scale(${s})">
  <ellipse cx="0" cy="330" rx="100" ry="22" fill="${C.deepest}" opacity="0.35"/>
  <rect x="-34" y="-250" width="68" height="50" rx="12" fill="${C.mid}"/>
  <path d="M-40 -200 h80 c0 50 60 60 60 130 v370 a30 30 0 0 1 -30 30 h-140 a30 30 0 0 1 -30 -30 v-370 c0 -70 60 -80 60 -130 Z" fill="${C.aquaLight}" opacity="0.92"/>
  <rect x="-100" y="40" width="200" height="120" fill="${C.aqua}"/>
  <path d="M-100 110 q50 -30 100 0 t100 0" stroke="#FFFFFF" stroke-width="10" fill="none" stroke-linecap="round"/>
  <rect x="-70" y="-60" width="22" height="340" rx="11" fill="#FFFFFF" opacity="0.4"/>
</g>`;
const ice = (x, y, s, rot) =>
	`<g transform="translate(${x} ${y}) rotate(${rot}) scale(${s})"><rect x="-45" y="-45" width="90" height="90" rx="20" fill="#E9FBFF" opacity="0.9"/><rect x="-28" y="-30" width="30" height="16" rx="8" fill="#FFFFFF"/></g>`;

const drinksArt = () =>
	[
		bubbles([
			[300, 560, 16],
			[330, 500, 10],
			[780, 560, 14],
			[800, 500, 9],
			[760, 450, 6]
		]),
		can(400, 840, 0.95, C.coral, C.gold),
		bottle(690, 860, 0.95),
		ice(250, 1110, 1, -14),
		ice(840, 1130, 0.85, 18)
	].join('\n');
const drinks = svgDoc(
	[
		water(),
		beams(),
		sardines(-150, 600, 0.85),
		seabed(),
		logoBadge(),
		drinksArt(),
		textPanel(1240, 390),
		adText([
			['h', 112, 1380, 'Ice-cold drinks'],
			['g', 84, 1490, 'after your dive'],
			['s', 52, 1580, 'Open 24 hours in the lobby']
		])
	].join('\n'),
	'',
	fontCss
);

const chips = (x, y, s) => `<g transform="translate(${x} ${y}) scale(${s})">
  <ellipse cx="0" cy="300" rx="150" ry="26" fill="${C.deepest}" opacity="0.35"/>
  <path d="M-150 -240 l25 -22 l25 22 l25 -22 l25 22 l25 -22 l25 22 l25 -22 l25 22 l25 -22 l25 22 l25 -22 l25 22 C170 -100 170 140 150 260 l-25 22 l-25 -22 l-25 22 l-25 -22 l-25 22 l-25 -22 l-25 22 l-25 -22 l-25 22 l-25 -22 l-25 22 l-25 -22 C-170 140 -170 -100 -150 -240 Z" fill="${C.gold}"/>
  <circle cx="0" cy="-40" r="92" fill="#FFFFFF" opacity="0.9"/>
  <g fill="#F2C46B"><ellipse cx="-28" cy="-52" rx="46" ry="30" transform="rotate(-20 -28 -52)"/><ellipse cx="30" cy="-30" rx="46" ry="30" transform="rotate(16 30 -30)"/></g>
  <path d="M-150 140 q75 -40 150 0 t150 0 v70 q-75 -40 -150 0 t-150 0 Z" fill="${C.coral}"/>
  <rect x="-118" y="-190" width="24" height="380" rx="12" fill="#FFFFFF" opacity="0.3"/>
</g>`;
const sunscreen = (x, y, s) => `<g transform="translate(${x} ${y}) scale(${s})">
  <ellipse cx="0" cy="300" rx="100" ry="22" fill="${C.deepest}" opacity="0.35"/>
  <rect x="-60" y="-260" width="120" height="70" rx="18" fill="${C.coral}"/>
  <path d="M-90 -190 h180 l-12 470 a20 20 0 0 1 -20 20 h-116 a20 20 0 0 1 -20 -20 Z" fill="${C.sand}"/>
  <circle cx="0" cy="-20" r="56" fill="${C.gold}"/>
  <g stroke="${C.gold}" stroke-width="12" stroke-linecap="round">
    <path d="M0 -100 v-24"/><path d="M0 60 v24"/><path d="M-80 -20 h-24"/><path d="M80 -20 h24"/>
    <path d="M-57 -77 l-16 -16"/><path d="M57 37 l16 16"/><path d="M57 -77 l16 -16"/><path d="M-57 37 l-16 16"/>
  </g>
  <path d="M-80 160 q40 -26 80 0 t80 0" stroke="${C.aqua}" stroke-width="14" fill="none" stroke-linecap="round"/>
  <rect x="-66" y="-150" width="20" height="380" rx="10" fill="#FFFFFF" opacity="0.4"/>
</g>`;
const snacksArt = () =>
	[
		bubbles([
			[640, 600, 12],
			[620, 540, 8],
			[200, 640, 14]
		]),
		chips(390, 860, 0.95),
		sunscreen(730, 880, 0.9)
	].join('\n');
const snacks = svgDoc(
	[
		water(),
		beams(),
		turtle(860, 560, 0.55, -14),
		seabed(),
		logoBadge(),
		snacksArt(),
		textPanel(1240, 390),
		adText([
			['h', 96, 1380, 'Snacks &amp; sunscreen'],
			['g', 84, 1490, 'for the beach'],
			['s', 52, 1580, 'Grab what you need, 24 hours']
		])
	].join('\n'),
	'',
	fontCss
);

// Philippine bill colours: ₱50 red, ₱100 violet.
const bill = (x, y, rot, color, value) => `<g transform="translate(${x} ${y}) rotate(${rot})">
  <rect x="-290" y="-140" width="580" height="280" rx="34" fill="${C.deepest}" opacity="0.35" transform="translate(14 18)"/>
  <rect x="-290" y="-140" width="580" height="280" rx="34" fill="${color}"/>
  <rect x="-262" y="-112" width="524" height="224" rx="22" fill="none" stroke="#FFFFFF" stroke-opacity="0.55" stroke-width="6"/>
  <circle cx="175" cy="0" r="74" fill="#FFFFFF" opacity="0.2"/>
  <text x="-252" y="-62" font-size="44" style="font-weight:900;fill:#FFFFFF">₱</text>
  <text x="-70" y="54" font-size="150" text-anchor="middle" style="font-weight:900;fill:#FFFFFF">${value}</text>
  <text x="175" y="24" font-size="64" text-anchor="middle" style="font-weight:900;fill:#FFFFFF;opacity:0.75">₱</text>
</g>`;
const billsArt = () => [bill(470, 690, -10, '#C8413B', 50), bill(610, 930, 7, '#7B5CC4', 100)].join('\n');
const bills = svgDoc(
	[
		water(),
		beams(),
		bubbles([
			[200, 1080, 14],
			[230, 1020, 9],
			[880, 520, 12],
			[900, 470, 7]
		]),
		seabed(),
		logoBadge(),
		billsArt(),
		textPanel(1240, 390),
		adText([
			['h', 96, 1380, 'We take ₱50 &amp; ₱100'],
			['g', 84, 1490, 'bills only'],
			['s', 52, 1580, 'Insert a bill, then tap your item']
		])
	].join('\n'),
	'',
	fontCss
);

// ---------- Landscape (16:9) versions: same art and copy ----------
const drinksWide = landscapeAd({
	ambient: sardines(1180, 140, 0.8),
	art: drinksArt(),
	head: ['Ice-cold', 'drinks'],
	gold: 'after your dive',
	sub: 'Open 24 hours in the lobby'
});
const snacksWide = landscapeAd({
	ambient: turtle(1660, 130, 0.38, -10),
	art: snacksArt(),
	head: ['Snacks &amp;', 'sunscreen'],
	gold: 'for the beach',
	sub: 'Grab what you need, 24 hours'
});
const billsWide = landscapeAd({
	ambient: bubbles([
		[1000, 160, 12],
		[1024, 110, 8],
		[1800, 150, 10]
	]),
	art: billsArt(),
	head: ['We take', '₱50 &amp; ₱100'],
	gold: 'bills only',
	sub: 'Insert a bill, then tap your item'
});

writeFileSync(join(root, 'static/ads/drinks.svg'), drinks);
writeFileSync(join(root, 'static/ads/snacks.svg'), snacks);
writeFileSync(join(root, 'static/ads/bills.svg'), bills);
writeFileSync(join(root, 'static/ads/drinks-landscape.svg'), drinksWide);
writeFileSync(join(root, 'static/ads/snacks-landscape.svg'), snacksWide);
writeFileSync(join(root, 'static/ads/bills-landscape.svg'), billsWide);
console.log('ok', reef.length, drinks.length, snacks.length, bills.length, drinksWide.length, snacksWide.length, billsWide.length);
