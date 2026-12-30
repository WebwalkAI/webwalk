// Draws the app icon (the mark, a round play button out for a walk, on a dark tile) at every size Windows asks for, and packs them
// into icons/icon.ico. Run it again after changing the mark:
//
//   npx electron tools/make-icon.mjs
//
// It uses Electron only as a place to draw: a hidden page with a canvas.
import { app, BrowserWindow } from 'electron';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const out = join(fileURLToPath(new URL('..', import.meta.url)), 'icons');
const SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256];   // what goes into the Windows .ico
const LARGE = [512, 1024];                                // drawn as pictures only
// A Mac icon leaves a margin around its tile (about a tenth of the picture on each side), or it looks
// oversized beside the others in the Dock. That one is drawn separately, as icon-mac.png.
const MAC_MARGIN = 0.1;

// The tile is drawn on a 64 by 64 grid and the mark on its own 100 by 100 one, as in ui.js. Small sizes get
// a larger figure on thicker legs and no edge, or they turn to mush.
const DRAW = `
  (sizes => sizes.map(([size, margin]) => {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d');
    g.translate(size * margin, size * margin);
    g.scale(size * (1 - 2 * margin) / 64, size * (1 - 2 * margin) / 64);
    const tile = new Path2D();
    tile.roundRect(1, 1, 62, 62, 14);
    g.fillStyle = '#0B0B0D';
    g.fill(tile);
    if (size >= 48) { g.strokeStyle = '#2C2C33'; g.lineWidth = 1; g.stroke(tile); }
    const small = size <= 32, by = small ? 0.6 : 0.52;
    g.translate(32, 32); g.scale(by, by); g.translate(-52, small ? -49 : -50.5);
    g.fillStyle = g.strokeStyle = '#FF6B1A';
    g.lineWidth = small ? 13 : 9.5;
    g.lineCap = g.lineJoin = 'round';
    g.stroke(new Path2D(small ? 'M41 62L32 84L44 87M59 62L69 82L81 79' : 'M42 62L33 86L44 88M58 62L68 84L79 81'));
    // The head is a disc with the play sign cut out of it: the two outlines run opposite ways.
    g.fill(new Path2D(small
      ? 'M50 6A31 31 0 1 0 50 68A31 31 0 1 0 50 6ZM42.5 25Q42.5 20 46.8 22.6L64.5 33.3Q68.5 37 64.5 40.7L46.8 51.4Q42.5 54 42.5 49Z'
      : 'M50 8A30 30 0 1 0 50 68A30 30 0 1 0 50 8ZM43 27Q43 22.5 47 24.8L63.5 34.6Q67 38 63.5 41.4L47 51.2Q43 53.5 43 49Z'));
    return c.toDataURL('image/png');
  }))(${JSON.stringify([...[...SIZES, ...LARGE].map(size => [size, 0]), [1024, MAC_MARGIN]])})`;

// Not awaited at the top of the file: Electron only becomes ready once this file has finished loading.
app.whenReady().then(async () => {
const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
await win.loadURL('about:blank');
const pngs = (await win.webContents.executeJavaScript(DRAW)).map(url => Buffer.from(url.split(',')[1], 'base64'));
await mkdir(out, { recursive: true });
for (const [i, size] of [...SIZES, ...LARGE].entries()) await writeFile(join(out, `icon-${size}.png`), pngs[i]);
await writeFile(join(out, 'icon-mac.png'), pngs.at(-1));

// An .ico file is a short table of contents followed by the pictures themselves, which may be PNGs.
const head = Buffer.alloc(6 + 16 * SIZES.length);
head.writeUInt16LE(1, 2);
head.writeUInt16LE(SIZES.length, 4);
let at = head.length;
for (const [i, size] of SIZES.entries()) {
  const e = 6 + 16 * i;
  head.writeUInt8(size === 256 ? 0 : size, e);       // 0 stands for 256
  head.writeUInt8(size === 256 ? 0 : size, e + 1);
  head.writeUInt16LE(1, e + 4);                       // colour planes
  head.writeUInt16LE(32, e + 6);                      // bits per pixel
  head.writeUInt32LE(pngs[i].length, e + 8);
  head.writeUInt32LE(at, e + 12);
  at += pngs[i].length;
}
await writeFile(join(out, 'icon.ico'), Buffer.concat([head, ...pngs.slice(0, SIZES.length)]));
console.log(`wrote ${SIZES.length} sizes and icon.ico to ${out}`);
app.quit();
}).catch(err => { console.error(err); app.exit(1); });
