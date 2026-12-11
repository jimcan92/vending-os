// Demo product pictures for the simulator catalog: flat-vector, generic packaging shapes
// (bottle, carton, chip bag, biscuit pack, noodle cup) in each product's usual colours with the
// name in plain text. No real photos or logos. PLACEHOLDERS: real photos (background removed,
// PNG) replace them by slot in static/products/<slot>.png.
//
// Usage:
//   node scripts/gen-sample-products.mjs <repo root>            write the SVGs (to the OS temp dir) only
//   PLAYWRIGHT_CORE=<dir of playwright-core> CHROME=<chromium binary> \
//     node scripts/gen-sample-products.mjs <repo root>          also rasterise to PNG (600x800,
//                                                               transparent) as static/products/<slot>.png
// Slots follow the simulator catalog (daemon/src/simulator.ts): slot N shows PRODUCTS[(N-1) % 20].
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = process.argv[2] ?? '.';
const SLOTS = 60;
const W = 600;
const H = 800;

// Same order as PRODUCTS in daemon/src/simulator.ts.
const PRODUCTS = [
	['Coke', bottle({ liquid: '#3B1A12', label: '#D7262E', cap: '#D7262E', text: '#FFFFFF' })],
	['Sprite', bottle({ liquid: '#CDEFD0', glass: '#2F9E58', label: '#1F7A43', cap: '#1F7A43', text: '#FFE14D', clear: true })],
	['Royal', bottle({ liquid: '#F7941D', label: '#0B4EA2', cap: '#F7941D', text: '#FFFFFF' })],
	['C2 Apple', bottle({ liquid: '#C9E27A', label: '#2E8B3A', cap: '#E8F3D2', text: '#FFFFFF', clear: true })],
	['Nature Spring', bottle({ liquid: '#D6F0FA', label: '#1F6FB5', cap: '#2E86D1', text: '#FFFFFF', clear: true })],
	['Gatorade', bottle({ liquid: '#3BA7E5', label: '#F26B1D', cap: '#F26B1D', text: '#FFFFFF' })],
	['Kopiko 78', bottle({ liquid: '#6B3E1F', label: '#3A2417', cap: '#C8A27A', text: '#F4D7A8', small: true })],
	['Zesto', carton({ body: '#F58220', face: '#FFF4D6', text: '#E0561B', fruit: '#F9A825' })],
	['Piattos', chipBag({ body: '#2D9C4A', band: '#F6D33C', text: '#FFFFFF', chip: '#F2C462' })],
	['Nova', chipBag({ body: '#6A3FA0', band: '#F2B233', text: '#FFFFFF', chip: '#C79A4B' })],
	['Chippy', chipBag({ body: '#D32F2F', band: '#FFD54F', text: '#FFFFFF', chip: '#F0B95B' })],
	['Oishi Prawn', chipBag({ body: '#F57C00', band: '#C62828', text: '#FFFFFF', chip: '#F7C9A1' })],
	['Cream-O', biscuitPack({ body: '#1A2340', band: '#2F4AA0', text: '#FFFFFF', cookie: '#2B1A12', filling: '#FFFFFF' })],
	['SkyFlakes', biscuitPack({ body: '#1E73BE', band: '#FFFFFF', text: '#1E73BE', cookie: '#E9C27A', filling: null })],
	['Rebisco', biscuitPack({ body: '#C62828', band: '#FFE082', text: '#B71C1C', cookie: '#D9A55B', filling: '#FFF3E0' })],
	['Hansel', biscuitPack({ body: '#EF6C00', band: '#5D3A1A', text: '#FFFFFF', cookie: '#E3B26A', filling: null })],
	['Boy Bawang', chipBag({ body: '#F4C20D', band: '#C62828', text: '#FFFFFF', chip: '#E3B04B', corn: true })],
	['Clover Chips', chipBag({ body: '#43A047', band: '#FDD835', text: '#FFFFFF', chip: '#F3D27A' })],
	['Nissin Cup', noodleCup({ body: '#FFFFFF', band: '#D7262E', text: '#D7262E', lid: '#E9EEF1' })],
	['Lucky Me Cup', noodleCup({ body: '#FFFFFF', band: '#2E9D3E', text: '#2E9D3E', lid: '#F6E7A6' })]
];

// ---------------------------------------------------------------- helpers

const fontDir = join(root, 'node_modules/@fontsource-variable/nunito/files');
const font = readFileSync(join(fontDir, 'nunito-latin-wght-normal.woff2')).toString('base64');
const fontCss = `@font-face{font-family:'PNunito';font-weight:200 1000;src:url(data:font/woff2;base64,${font}) format('woff2');}
text{font-family:'PNunito','Nunito',sans-serif;font-weight:900;}`;

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

/** Name centred at (cx, cy), wrapped to two lines when long, sized to fit `width`. */
function label(name, cx, cy, width, color, max = 96, stroke = null) {
	const words = name.split(' ');
	const lines = name.length > 9 && words.length > 1 ? [words.slice(0, -1).join(' '), words.at(-1)] : [name];
	const longest = Math.max(...lines.map((l) => l.length));
	const size = Math.min(max, Math.floor(width / (longest * 0.56)));
	const lh = size * 1.02;
	const y0 = cy - ((lines.length - 1) * lh) / 2 + size * 0.35;
	const st = stroke ? ` stroke="${stroke}" stroke-width="${Math.round(size / 9)}" paint-order="stroke" stroke-linejoin="round"` : '';
	return lines
		.map((l, i) => `<text x="${cx}" y="${Math.round(y0 + i * lh)}" font-size="${size}" text-anchor="middle" fill="${color}"${st}>${esc(l)}</text>`)
		.join('');
}

const zigzag = (x0, x1, y, h, n, up) => {
	const step = (x1 - x0) / n;
	let d = '';
	for (let i = 0; i < n; i++) d += ` L${x0 + step * (i + 0.5)} ${up ? y - h : y + h} L${x0 + step * (i + 1)} ${y}`;
	return d;
};

// ---------------------------------------------------------------- shapes

function bottle({ liquid, label: lab, cap, text, glass = null, clear = false, small = false }) {
	return (name) => {
		const s = small ? 0.86 : 1;
		const body = `M255 92 H345 V140 C345 196 452 224 452 304 V716 Q452 772 396 772 H204 Q148 772 148 716 V304 C148 224 255 196 255 140 Z`;
		const shell = clear
			? `<path d="${body}" fill="${glass ?? '#E6F6FB'}" fill-opacity="${glass ? 0.55 : 0.45}" stroke="#FFFFFF" stroke-opacity="0.7" stroke-width="6"/>
			   <clipPath id="liq"><path d="${body}"/></clipPath>
			   <rect x="140" y="250" width="320" height="530" fill="${liquid}" fill-opacity="0.85" clip-path="url(#liq)"/>`
			: `<path d="${body}" fill="${liquid}"/>`;
		return `<g transform="translate(300 ${small ? 70 : 0}) scale(${s}) translate(-300 0)">
  <ellipse cx="300" cy="782" rx="150" ry="14" fill="#000" fill-opacity="0.18"/>
  ${shell}
  <rect x="148" y="390" width="304" height="230" fill="${lab}"/>
  <path d="M148 590 q76 -26 152 0 t152 0 v30 h-304 Z" fill="#FFFFFF" fill-opacity="0.35"/>
  ${label(name, 300, 488, 270, text)}
  <rect x="246" y="24" width="108" height="76" rx="16" fill="${cap}"/>
  <g stroke="#000" stroke-opacity="0.18" stroke-width="5">${[262, 280, 298, 316, 334].map((x) => `<line x1="${x}" y1="34" x2="${x}" y2="92"/>`).join('')}</g>
  <rect x="242" y="92" width="116" height="16" rx="6" fill="${cap}"/>
  <path d="M190 300 C186 420 186 620 196 730" stroke="#FFFFFF" stroke-opacity="0.45" stroke-width="22" fill="none" stroke-linecap="round"/>
</g>`;
	};
}

function carton({ body, face, text, fruit }) {
	return (name) => `
  <ellipse cx="320" cy="782" rx="170" ry="14" fill="#000" fill-opacity="0.18"/>
  <line x1="380" y1="150" x2="430" y2="24" stroke="#FFFFFF" stroke-width="18" stroke-linecap="round"/>
  <line x1="380" y1="150" x2="430" y2="24" stroke="#E53935" stroke-width="6" stroke-dasharray="14 14"/>
  <polygon points="160,180 300,110 440,180" fill="${body}"/>
  <polygon points="440,180 500,150 500,744 440,772" fill="${body}" opacity="0.75"/>
  <polygon points="300,110 360,80 500,150 440,180" fill="${body}" opacity="0.85"/>
  <rect x="160" y="180" width="280" height="592" fill="${body}"/>
  <rect x="182" y="270" width="236" height="300" rx="30" fill="${face}"/>
  <circle cx="250" cy="650" r="54" fill="${fruit}"/><circle cx="340" cy="668" r="44" fill="${fruit}" opacity="0.85"/>
  <path d="M250 596 q10 -22 30 -26" stroke="#3E8E41" stroke-width="10" fill="none" stroke-linecap="round"/>
  ${label(name, 300, 420, 210, text, 92)}
  <rect x="178" y="200" width="20" height="550" rx="10" fill="#FFFFFF" opacity="0.3"/>`;
}

function chipBag({ body, band, text, chip, corn = false }) {
	return (name) => {
		const d = `M110 70${zigzag(110, 490, 70, 18, 12, true)} C512 300 512 540 490 750${zigzag(490, 110, 750, 18, 12, false)} C88 540 88 300 110 70 Z`;
		const chips = corn
			? [[230, 600], [300, 630], [370, 600], [265, 665], [340, 670]]
					.map(([x, y]) => `<ellipse cx="${x}" cy="${y}" rx="34" ry="44" fill="${chip}" stroke="#B9802B" stroke-width="5"/>`)
					.join('')
			: [[220, 610, -20], [300, 640, 10], [380, 605, 25], [260, 680, 5], [345, 690, -15]]
					.map(([x, y, r]) => `<ellipse cx="${x}" cy="${y}" rx="62" ry="40" fill="${chip}" transform="rotate(${r} ${x} ${y})" stroke="#000" stroke-opacity="0.08" stroke-width="4"/>`)
					.join('');
		return `
  <ellipse cx="300" cy="782" rx="190" ry="14" fill="#000" fill-opacity="0.18"/>
  <path d="${d}" fill="${body}"/>
  <path d="M104 140 Q300 110 496 140 L498 176 Q300 146 102 176 Z" fill="${band}"/>
  <path d="M100 330 Q300 300 500 330 L503 470 Q300 440 97 470 Z" fill="${band}"/>
  ${label(name, 300, 400, 380, text, 100, '#00000055')}
  ${chips}
  <path d="M150 120 C134 320 134 540 152 720" stroke="#FFFFFF" stroke-opacity="0.35" stroke-width="22" fill="none" stroke-linecap="round"/>`;
	};
}

function biscuitPack({ body, band, text, cookie, filling }) {
	return (name) => {
		const cookies = [0, 1, 2]
			.map((i) => {
				const cy = 560 + i * 62;
				return filling
					? `<g><ellipse cx="300" cy="${cy}" rx="118" ry="30" fill="${cookie}"/><ellipse cx="300" cy="${cy - 14}" rx="112" ry="22" fill="${filling}"/><ellipse cx="300" cy="${cy - 26}" rx="118" ry="28" fill="${cookie}"/></g>`
					: `<g><rect x="190" y="${cy - 38}" width="220" height="56" rx="10" fill="${cookie}"/>${[220, 260, 300, 340, 380].map((x) => `<circle cx="${x}" cy="${cy - 10}" r="4" fill="#00000033"/>`).join('')}</g>`;
			})
			.join('');
		return `
  <ellipse cx="300" cy="782" rx="180" ry="14" fill="#000" fill-opacity="0.18"/>
  <path d="M136 80${zigzag(136, 464, 80, 16, 10, true)} V760${zigzag(464, 136, 760, 16, 10, false)} Z" fill="${body}"/>
  <rect x="136" y="110" width="328" height="34" fill="#FFFFFF" fill-opacity="0.2"/>
  <rect x="136" y="250" width="328" height="210" fill="${band}"/>
  ${label(name, 300, 355, 290, text === band ? body : text, 92)}
  <rect x="170" y="490" width="260" height="230" rx="30" fill="#FFFFFF" fill-opacity="0.16"/>
  ${cookies}
  <rect x="152" y="110" width="22" height="620" rx="11" fill="#FFFFFF" opacity="0.25"/>`;
	};
}

function noodleCup({ body, band, text, lid }) {
	return (name) => `
  <ellipse cx="300" cy="782" rx="170" ry="16" fill="#000" fill-opacity="0.18"/>
  <path d="M84 150 L156 766 Q300 792 444 766 L516 150 Z" fill="${body}"/>
  <path d="M98 272 L120 456 Q300 486 480 456 L502 272 Q300 302 98 272 Z" fill="${band}"/>
  <path d="M132 560 L140 640 Q300 664 460 640 L468 560 Q300 584 132 560 Z" fill="${band}" opacity="0.85"/>
  ${label(name, 300, 372, 320, '#FFFFFF', 64)}
  <text x="300" y="625" font-size="40" text-anchor="middle" fill="#FFFFFF">noodles</text>
  <ellipse cx="300" cy="150" rx="222" ry="44" fill="${lid}" stroke="#B0BEC5" stroke-width="6"/>
  <path d="M470 140 L560 96 Q576 112 560 128 L486 164 Z" fill="${lid}" stroke="#B0BEC5" stroke-width="5"/>
  <ellipse cx="300" cy="146" rx="150" ry="24" fill="#FFFFFF" fill-opacity="0.4"/>
  <path d="M120 200 L170 740" stroke="#000" stroke-opacity="0.06" stroke-width="26" stroke-linecap="round"/>`;
}

// ---------------------------------------------------------------- output

const svgs = PRODUCTS.map(([name, draw]) =>
	`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"><defs><style>${fontCss}</style></defs>${draw(name)}</svg>`
);
const svgDir = join(tmpdir(), 'vending-sample-products');
mkdirSync(svgDir, { recursive: true });
svgs.forEach((svg, i) => writeFileSync(join(svgDir, `${String(i + 1).padStart(2, '0')}.svg`), svg));
console.log(`wrote ${svgs.length} SVGs to ${svgDir}`);

if (!process.env.PLAYWRIGHT_CORE || !process.env.CHROME) {
	console.log('set PLAYWRIGHT_CORE and CHROME to rasterise to static/products/<slot>.png');
	process.exit(0);
}
const require = createRequire(join(process.env.PLAYWRIGHT_CORE, '/'));
const { chromium } = require('playwright-core');
const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: W, height: H } });
const outDir = join(root, 'static/products');
mkdirSync(outDir, { recursive: true });
const pngs = [];
for (const svg of svgs) {
	await page.setContent(`<!doctype html><html><body style="margin:0;background:transparent">${svg}</body></html>`);
	await page.evaluate(() => document.fonts.ready);
	pngs.push(await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: W, height: H } }));
}
await browser.close();
for (let slot = 1; slot <= SLOTS; slot++) writeFileSync(join(outDir, `${slot}.png`), pngs[(slot - 1) % pngs.length]);
console.log(`wrote ${SLOTS} PNGs to ${outDir}`);
