// Collect module declarations from a frozen project; never render a movie.
import fs from 'node:fs/promises';
import {coveredCharacters, actualCharacters, fontNameIdentifiers} from './font_cmap.mjs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {crc32, deflateSync} from 'node:zlib';
if (!process.env.HYPERFRAMES_CLI) throw new Error('Runtime is not configured: HYPERFRAMES_CLI');
// The host ships only the runtime's puppeteer-core; .studio/parser is a development toolchain.
const puppeteer = createRequire(process.env.HYPERFRAMES_CLI)('puppeteer-core');
const input = JSON.parse(await fs.readFile(process.argv[2], 'utf8'));
const directory = await fs.realpath(input.project);
// Only a missing lock means "no declarations"; a damaged or non-object lock is an error.
let lock;
try { lock = JSON.parse(await fs.readFile(path.join(directory,'appearance-lock.json'),'utf8')); }
catch (error) { if (error.code !== 'ENOENT') throw error; lock = {}; }
if (!lock || typeof lock !== 'object' || Array.isArray(lock)) throw new Error('appearance-lock.json must be a JSON object');
// Declared fonts (card fonts, even an empty list, or a Theme) forbid falling back to local font files.
const declaredFonts = lock.card_fonts != null || lock.selection?.theme != null;
let components;
try { components = JSON.parse(await fs.readFile(path.join(directory,'COMPONENT_LOCK.json'),'utf8')).components; }
catch (error) { if (error.code !== 'ENOENT') throw error; }
// HarnessFigures validates anchors against the original image dimensions.
const characterDirectories = [...(lock.assets || []), ...(components || [])]
  .filter(asset => (asset.kind || asset.asset_kind) === 'character')
  .map(asset => path.join(directory, asset.vendor_path) + path.sep);

// Read only the dimensions of PNG and WebP textures. Other image formats
// use their original response so their metadata and load behavior are preserved.
function imageDimensions(header) {
  if (header.length >= 24 && header.subarray(0, 8).equals(pngSignature) &&
      header.toString('ascii', 12, 16) === 'IHDR') {
    return [header.readUInt32BE(16), header.readUInt32BE(20)];
  }
  if (header.length < 30 || header.toString('ascii', 0, 4) !== 'RIFF' || header.toString('ascii', 8, 12) !== 'WEBP') return;
  switch (header.toString('ascii', 12, 16)) {
    case 'VP8X': return [1 + header.readUIntLE(24, 3), 1 + header.readUIntLE(27, 3)];
    case 'VP8L': {
      if (header[20] !== 0x2f) return;
      const dimensions = header.readUInt32LE(21);
      return [1 + (dimensions & 0x3fff), 1 + ((dimensions >>> 14) & 0x3fff)];
    }
    case 'VP8 ': {
      if (header.readUIntLE(23, 3) !== 0x2a019d) return;
      return [header.readUInt16LE(26) & 0x3fff, header.readUInt16LE(28) & 0x3fff];
    }
  }
}

const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');
const imagePlaceholders = new Map();
function pngChunk(type, data) {
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length);
  chunk.write(type, 4);
  data.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
  return chunk;
}

// Preserve intrinsic dimensions and give the browser a cheap, solid 1-bit PNG.
async function imagePlaceholder(handle) {
  const header = Buffer.alloc(30);
  const {bytesRead} = await handle.read(header, 0, header.length, 0);
  const dimensions = imageDimensions(header.subarray(0, bytesRead));
  if (!dimensions || dimensions.some(size => size < 1 || size > 16384)) return;
  const [width, height] = dimensions;
  const key = width + 'x' + height;
  if (!imagePlaceholders.has(key)) {
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 1;
    const pixels = Buffer.alloc((1 + Math.ceil(width / 8)) * height);
    imagePlaceholders.set(key, Buffer.concat([pngSignature, pngChunk('IHDR', ihdr),
      pngChunk('IDAT', deflateSync(pixels)), pngChunk('IEND', Buffer.alloc(0))]));
  }
  return imagePlaceholders.get(key);
}

// A short WebM with black VP8 video and silent Opus audio.
const mediaPlaceholder = Buffer.from([
  'GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQRChYECGFOAZwH/////////EU2bdKtNu4tTq4QVSalmU6yBoU27i1Or',
  'hBZUrmtTrIG7TbuMU6uEElTDZ1OsggFn7AEAAAAAAABoAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmlSrX',
  'sYMPQkBNgIRMYXZmV0GETGF2ZhZUrmtApq4BAAAAAAAAONeBAXPFiAAAAAAAAAABnIEAIrWcg3VuZIiBAIaFVl9WUDiDgQEj',
  '44OEBfXhAOCJsIECuoECmoECrgEAAAAAAABc14ECc8WIAAAAAAAAAAKcgQAitZyDdW5kiIEAhoZBX09QVVNWqoNjLqBWu4QE',
  'xLQAg4EC4ZGfgQG1iEDncAAAAAAAYmSBEGOik09wdXNIZWFkAQE4AYC7AAAAAAASVMNn2XNzqWPAi2PFiAAAAAAAAAABZ8iY',
  'RaOHRU5DT0RFUkSHi0xhdmMgbGlidnB4c3OqY8CLY8WIAAAAAAAAAAJnyJlFo4dFTkNPREVSRIeMTGF2YyBsaWJvcHVzH0O2',
  'debngQCjh4IAAID4//6jooEAB4AQAgCdASoCAAIAC8cIhYWIhYSIP4IADA1gAP7mtQCjh4IAFYD4//6jh4IAKYD4//6jh4IA',
  'PYD4//6jh4IAUYD4//6gkKGHggBlAPj//nWihADN/mA=',
].join(''), 'base64');
const browser = await puppeteer.launch({executablePath: process.env.HYPERFRAMES_BROWSER_PATH || process.env.CHROME_PATH || '/usr/bin/google-chrome', headless: true, args: process.platform === 'linux' || process.env.HYPERFRAMES_BROWSER_NO_SANDBOX === '1' ? ['--no-sandbox'] : []});
const errors = [], items = new Map(), domTexts = [];
// Font files served from inside the closure, by request URL.
const closureFontsByUrl = new Map();
const fontExtensions = ['.otf', '.ttf', '.woff', '.woff2'];
try {
  const page = await browser.newPage();
  await page.setViewport({width: input.width || 1920, height: input.height || 1080});
  await page.evaluateOnNewDocument(() => {
    // Record every constructed FontFace source; buffers keep the URL they were fetched from.
    window.__hfFontSources = [];
    const fetchedFrom = new WeakMap();
    const arrayBuffer = Response.prototype.arrayBuffer;
    Response.prototype.arrayBuffer = function () {
      const url = this.url;
      return arrayBuffer.call(this).then(buffer => { fetchedFrom.set(buffer, url); return buffer; });
    };
    const NativeFontFace = window.FontFace;
    if (NativeFontFace) {
      const FontFace = function FontFace(family, source, descriptors) {
        const record = {family: String(family)};
        if (typeof source === 'string') Object.assign(record, {kind: 'string', source});
        else {
          const view = ArrayBuffer.isView(source), buffer = view ? source.buffer : source;
          const whole = !view || source.byteOffset === 0 && source.byteLength === buffer?.byteLength;
          Object.assign(record, {kind: 'buffer', byteLength: source?.byteLength ?? null,
            url: whole && buffer instanceof ArrayBuffer ? fetchedFrom.get(buffer) ?? null : null});
          try { record.bytes = view ? buffer.slice(source.byteOffset, source.byteOffset + source.byteLength) : buffer.slice(0); }
          catch { record.bytes = null; }
        }
        window.__hfFontSources.push(record);
        return Reflect.construct(NativeFontFace, [family, source, descriptors], new.target || FontFace);
      };
      FontFace.prototype = NativeFontFace.prototype;
      Object.setPrototypeOf(FontFace, NativeFontFace);
      window.FontFace = FontFace;
    }
    window.__hfCanvasTexts = new Map();
    // Any canvas context, in the DOM or offscreen, requires a registered texts() inventory.
    window.__hfCanvasUsed = false;
    for (const Canvas of [window.HTMLCanvasElement, window.OffscreenCanvas]) {
      if (!Canvas) continue;
      const getContext = Canvas.prototype.getContext;
      Canvas.prototype.getContext = function (...args) {
        const context = getContext.apply(this, args);
        if (context) window.__hfCanvasUsed = true; // a failed capability probe draws nothing
        return context;
      };
    }
    for (const Context of [window.CanvasRenderingContext2D, window.OffscreenCanvasRenderingContext2D]) {
      if (!Context) continue;
      for (const name of ['fillText', 'strokeText']) {
        const draw = Context.prototype[name];
        Context.prototype[name] = function (text, ...args) {
          const value = {text:String(text), font:this.font};
          window.__hfCanvasTexts.set(JSON.stringify(value), value);
          return draw.call(this, text, ...args);
        };
      }
    }
  });
  page.on('pageerror', error => errors.push(error.message));
  await page.setRequestInterception(true);
  page.on('request', async request => {
    try {
      const url = new URL(request.url());
      if (url.protocol === 'data:') return await request.continue(); // in-page data; data: fonts are classified from the page
      if (url.origin !== 'http://source.test') throw new Error('External source request');
      if (url.pathname === '/favicon.ico') return await request.abort(); // Chromium's own tab icon, not page content
      const source = path.join(directory, decodeURIComponent(url.pathname));
      const file = await fs.realpath(source);
      if (!file.startsWith(directory + path.sep)) throw new Error('Source path escaped snapshot');
      const resourceType = request.resourceType();
      const characterImage = resourceType === 'image' && characterDirectories.some(prefix => source.startsWith(prefix) || file.startsWith(prefix));
      if ((resourceType === 'image' && !characterImage) || resourceType === 'media') {
        // Require an existing, readable file in the closure without reading its payload.
        if (!(await fs.stat(file)).isFile()) throw new Error('Source is not a file: ' + url.pathname);
        const image = resourceType === 'image';
        const handle = await fs.open(file, 'r');
        let body;
        try { body = image ? await imagePlaceholder(handle) : mediaPlaceholder; }
        finally { await handle.close(); }
        if (body) return await request.respond({status: 200, body,
          contentType: image ? 'image/png' : 'video/webm'});
      }
      const types = {'.js':'text/javascript', '.mjs':'text/javascript', '.json':'application/json', '.html':'text/html', '.css':'text/css', '.woff':'font/woff', '.woff2':'font/woff2', '.ttf':'font/ttf', '.otf':'font/otf'};
      if (fontExtensions.includes(path.extname(file).toLowerCase())) closureFontsByUrl.set(url.href, file);
      await request.respond({status: 200, body: await fs.readFile(file), contentType: (types[path.extname(file)] || 'application/octet-stream') + (['.html','.js','.mjs','.css','.json'].includes(path.extname(file)) ? '; charset=utf-8' : '')});
    } catch (error) { errors.push(error.message); await request.abort(); }
  });
  await page.goto('http://source.test/index.html', {waitUntil:'domcontentloaded'});
  // Keep load handlers and initial font work ahead of the first seek.
  await page.evaluate(async () => {
    if (document.readyState !== 'complete') await new Promise(resolve => window.addEventListener('load', resolve, {once:true}));
    await document.fonts.ready;
  });
  await page.waitForNetworkIdle();
  for (const scene of input.scenes) for (const time of [scene.start, scene.start + scene.duration / 2, scene.start + scene.duration - .001]) {
    await page.evaluate(async time => {
      await window.__example?.ready;
      const pending = [];
      for (const timeline of Object.values(window.__timelines || {})) timeline.totalTime?.(time, true);
      window.dispatchEvent(new CustomEvent('hf-seek', {detail:{time, waitUntil: promise => pending.push(promise)}}));
      await Promise.all(pending); await document.fonts.ready;
    }, time);
    domTexts.push(...await page.evaluate(() => {
      const result=[], walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
      while(walker.nextNode()) { const node=walker.currentNode, element=node.parentElement;
        if(node.textContent.trim() && element?.closest('[data-hf-layer="text"], [data-hf-layer="captions"]'))
          result.push({text:node.textContent, font_family:getComputedStyle(element).fontFamily});
      } return result;
    }));
    for (const frame of page.frames()) {
      const inventory = await frame.evaluate(() => {
        if((document.querySelector('canvas') || window.__hfCanvasUsed) && !window.__hfTextSources?.size) throw Error('Canvas module requires a registered texts() inventory, including an empty inventory for graphics only');
        return [...(window.__hfTextSources || [])].flatMap(source => source());
      });
      for (const item of inventory) {
        if (!item.scene) throw new Error('Module text requires a Scene identity');
        const key = JSON.stringify([item.scene, item.asset, item.id]);
        if (items.has(key) && JSON.stringify(items.get(key)) !== JSON.stringify(item)) throw new Error('Module text inventory changes across seeks');
        items.set(key, item);
      }
    }
  }
  if (page.frames().length > 1 && items.size) throw new Error('Nested module text time mapping is not verified');
  const values = [...items.values()];
  for (const item of values) for (const time of [item.start, (item.start + item.end) / 2, item.end - .001]) {
    await page.evaluate(async time => {
      const pending = [];
      for (const timeline of Object.values(window.__timelines || {})) timeline.totalTime?.(time, true);
      window.dispatchEvent(new CustomEvent('hf-seek', {detail:{time, waitUntil: promise => pending.push(promise)}}));
      await Promise.all(pending);
    }, time);
  }
  const probeCount = await page.evaluate(async values => {
    const probes = values.flatMap((item,index) => item.embedded ? [{index,text:item.text,family:item.font_family}] : []);
    for (const draw of window.__hfCanvasTexts.values()) {
      if (!draw.text.trim()) continue;
      const matches = values.flatMap((item,index) => item.embedded && item.text.normalize('NFC').includes(draw.text.normalize('NFC')) ? [index] : []);
      if (!matches.length) throw Error('Canvas text missing from texts() inventory: ' + draw.text);
      for (const index of matches) probes.push({...draw,index});
    }
    window.__hfFontProbes = [];
    for (const probe of probes) for (const character of new Set(probe.text.normalize('NFC'))) {
      if (/[\p{Cc}\p{Cf}\p{Z}]/u.test(character)) continue;
      const node = document.createElement('span');
      node.dataset.hfFontProbe = String(window.__hfFontProbes.length); node.textContent = character;
      Object.assign(node.style, {position:'fixed', top:'0', left:'0', opacity:'0'});
      if (probe.font) node.style.font = probe.font;
      else Object.assign(node.style,{fontSize:'32px',fontFamily:probe.family || ''});
      document.body.append(node);
      window.__hfFontProbes.push({index: probe.index, character, node});
    }
    await document.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    for (const probe of window.__hfFontProbes) probe.stack = getComputedStyle(probe.node).fontFamily;
    return window.__hfFontProbes.length;
  }, values);
  const probes = await page.evaluate(() => window.__hfFontProbes.map(({index, character, stack}) => ({index, character, stack})));
  if (probes.length !== probeCount) throw new Error('Font probes changed while inspecting');
  // Every declared font face on the page: stylesheet @font-face rules and constructed FontFace objects.
  const page_fonts = await page.evaluate(() => {
    const faces = [];
    let unreadable = false;
    const visit = group => {
      let rules;
      try { rules = group.cssRules; } catch { unreadable = true; return; }
      for (const rule of rules || []) {
        if (rule instanceof CSSFontFaceRule) faces.push({family: rule.style.getPropertyValue('font-family'),
          src: rule.style.getPropertyValue('src'), base: rule.parentStyleSheet?.href || document.baseURI});
        else if (rule instanceof CSSImportRule) { if (rule.styleSheet) visit(rule.styleSheet); else unreadable = true; }
        else if (rule.cssRules) visit(rule);
      }
    };
    for (const sheet of [...document.styleSheets, ...(document.adoptedStyleSheets || [])]) visit(sheet);
    const constructed = window.__hfFontSources.map(({bytes, ...record}) => ({...record, hasBytes: !!bytes}));
    return {faces, constructed, unreadable, base: document.baseURI};
  });
  const cdp = await page.createCDPSession();
  await cdp.send('DOM.enable'); await cdp.send('CSS.enable');
  const {root} = await cdp.send('DOM.getDocument');
  const {nodeIds} = await cdp.send('DOM.querySelectorAll', {nodeId:root.nodeId, selector:'[data-hf-font-probe]'});
  const platformFonts = new Map();
  for (const nodeId of nodeIds) {
    const {node} = await cdp.send('DOM.describeNode', {nodeId});
    const id = Number(node.attributes[node.attributes.indexOf('data-hf-font-probe') + 1]);
    platformFonts.set(id, (await cdp.send('CSS.getPlatformFontsForNode', {nodeId})).fonts);
  }
  await cdp.detach();
  let fonts = lock.card_fonts?.fonts;
  if (!fonts && lock.selection?.theme) {
    const asset = lock.assets.find(asset => asset.ref === lock.selection.theme.ref);
    const metadata = JSON.parse(await fs.readFile(path.join(directory,asset.vendor_path,'asset.json'),'utf8'));
    const theme = JSON.parse(await fs.readFile(path.join(directory,asset.vendor_path,metadata.entry),'utf8'));
    fonts = (theme.fonts || []).map(font => ({...font,path:asset.vendor_path+'/'+font.path}));
  }
  if (!declaredFonts && closureFontsByUrl.size) {
    // The only local fallback: font files the page actually loaded from inside the closure.
    fonts = [...new Set(closureFontsByUrl.values())].map(file => ({path: path.relative(directory, file)}));
  }
  const fontFiles = [];
  for (const font of fonts || []) {
    const file = await fs.realpath(path.join(directory,font.path));
    if (!file.startsWith(directory+path.sep)) throw Error('Font escaped closure');
    fontFiles.push(file);
  }
  // With declared fonts only those files count as the closure; otherwise any font file inside it.
  const allowedClosureFiles = declaredFonts ? new Set(fontFiles) : null;
  const fileNames = new Map(), fileCoverage = new Map();
  const namesOf = async file => {
    if (!fileNames.has(file)) {
      let names;
      try { names = new Set([...fontNameIdentifiers(await fs.readFile(file))].map(name => name.toLowerCase())); }
      catch { names = new Set(); }
      fileNames.set(file, names);
    }
    return fileNames.get(file);
  };
  const taintedOpenTypeNames = new Set();
  let hasUnverifiableNonClosureFont = page_fonts.unreadable;
  const taint = bytes => {
    try { for (const name of fontNameIdentifiers(bytes)) taintedOpenTypeNames.add(name.toLowerCase()); }
    catch { hasUnverifiableNonClosureFont = true; }
  };
  const closureFile = async href => {
    const url = new URL(href);
    if (url.origin !== 'http://source.test') return null;
    try {
      const file = await fs.realpath(path.join(directory, decodeURIComponent(url.pathname)));
      return file.startsWith(directory + path.sep) && (await fs.stat(file)).isFile() ? file : null;
    } catch { return null; }
  };
  const fromFile = async file => {
    if (file && (allowedClosureFiles ? allowedClosureFiles.has(file) : true)) return {closure: true, file};
    if (file) for (const name of await namesOf(file)) taintedOpenTypeNames.add(name);
    return {closure: false};
  };
  const classifyUrl = async href => {
    const url = new URL(href);
    if (url.protocol === 'data:') {
      const comma = href.indexOf(',');
      if (comma < 0) { hasUnverifiableNonClosureFont = true; return {closure: false}; }
      const meta = href.slice(5, comma), payload = href.slice(comma + 1);
      try { taint(/;base64$/i.test(meta) ? Buffer.from(decodeURIComponent(payload), 'base64') : Buffer.from(decodeURIComponent(payload), 'latin1')); }
      catch { hasUnverifiableNonClosureFont = true; }
      return {closure: false};
    }
    if (url.protocol === 'blob:') { hasUnverifiableNonClosureFont = true; return {closure: false}; }
    return fromFile(await closureFile(href));
  };
  const sourceList = (src, base) => {
    const found = [];
    for (const match of String(src || '').matchAll(/(url|local)\(\s*(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|([^)]*?))\s*\)/gi)) {
      const value = (match[2] ?? match[3] ?? match[4] ?? '').trim();
      found.push(match[1].toLowerCase() === 'local' ? {local: value} : {url: new URL(value, base).href});
    }
    if (String(src || '').trim() && !found.length) hasUnverifiableNonClosureFont = true;
    return found;
  };
  const familyList = value => [...String(value || '').matchAll(/\s*("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^,]+)\s*(?:,|$)/g)]
    .map(match => { let name = match[1].trim(); name = /^["']/.test(name) ? name.slice(1, -1).replace(/\\(.)/g, '$1') : name.replace(/\s+/g, ' ');
      return name.toLowerCase(); }).filter(Boolean);
  const declaredFacesByFamily = new Map();
  const declare = (family, source) => {
    const key = familyList(family)[0];
    if (!key) return;
    if (!declaredFacesByFamily.has(key)) declaredFacesByFamily.set(key, []);
    declaredFacesByFamily.get(key).push(source);
  };
  for (const face of page_fonts.faces) for (const source of sourceList(face.src, face.base)) {
    if (source.local !== undefined) {
      if (source.local) taintedOpenTypeNames.add(source.local.toLowerCase());
      declare(face.family, {closure: false});
    } else declare(face.family, await classifyUrl(source.url));
  }
  for (const [position, record] of page_fonts.constructed.entries()) {
    if (record.kind === 'string') {
      for (const source of sourceList(record.source, page_fonts.base)) {
        if (source.local !== undefined) {
          if (source.local) taintedOpenTypeNames.add(source.local.toLowerCase());
          declare(record.family, {closure: false});
        } else declare(record.family, await classifyUrl(source.url));
      }
      continue;
    }
    if (!record.hasBytes) { hasUnverifiableNonClosureFont = true; declare(record.family, {closure: false}); continue; }
    // The bytes handed to FontFace, copied when it was constructed.
    const bytes = Buffer.from(await page.evaluate(position => {
      const bytes = new Uint8Array(window.__hfFontSources[position].bytes);
      let text = '';
      for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode.apply(null, bytes.subarray(at, at + 0x8000));
      return btoa(text);
    }, position), 'base64');
    // A buffer counts as its closure file only when its bytes are exactly that file's bytes.
    const file = record.url ? await closureFile(record.url) : null;
    if (file && bytes.equals(await fs.readFile(file))) { declare(record.family, await fromFile(file)); continue; }
    taint(bytes);
    declare(record.family, {closure: false});
  }
  const codepoint = character => 'U+' + character.codePointAt(0).toString(16).toUpperCase().padStart(4, '0');
  const coverageOf = async (file, character) => {
    const key = file + '\0' + character;
    if (!fileCoverage.has(key)) {
      let covered = false;
      try { covered = coveredCharacters(await fs.readFile(file), [character]).has(character); } catch {}
      fileCoverage.set(key, covered);
    }
    return fileCoverage.get(key);
  };
  // Four gates per embedded character: custom glyphs, no non-closure source in the stack,
  // rendered OpenType name proven to come from a closure file, and that file's cmap covers it.
  const missing = new Map();
  const miss = (index, character, reason) => {
    if (!missing.has(index)) missing.set(index, new Map());
    if (!missing.get(index).has(character)) missing.get(index).set(character, reason);
  };
  for (const [id, probe] of probes.entries()) {
    const used = platformFonts.get(id) || [];
    const faces = familyList(probe.stack).flatMap(family => declaredFacesByFamily.get(family) || []);
    if (!(used.length > 0 && used.every(font => font.isCustomFont && font.glyphCount > 0))) { miss(probe.index, probe.character, 'not_custom_font'); continue; }
    if (faces.some(face => !face.closure)) { miss(probe.index, probe.character, 'ambiguous_non_closure_font_source'); continue; }
    if (hasUnverifiableNonClosureFont) { miss(probe.index, probe.character, 'ambiguous_font_provenance'); continue; }
    const candidates = [...new Set(faces.map(face => face.file))];
    let matched = [], tainted = false;
    for (const font of used) {
      const rendered = [font.familyName, font.postScriptName].filter(Boolean).map(name => name.toLowerCase());
      if (rendered.some(name => taintedOpenTypeNames.has(name))) tainted = true;
      const hits = [];
      for (const file of candidates) { const names = await namesOf(file); if (rendered.some(name => names.has(name))) hits.push(file); }
      if (!hits.length) { matched = null; break; }
      matched.push(...hits);
    }
    if (tainted || matched === null) { miss(probe.index, probe.character, 'ambiguous_font_provenance'); continue; }
    let covered = false;
    for (const file of matched) if (await coverageOf(file, probe.character)) { covered = true; break; }
    if (!covered) miss(probe.index, probe.character, 'cmap_missing');
  }
  let captionText = '';
  try {
    const cues=JSON.parse(await fs.readFile(path.join(directory,'runtime/cues.json'),'utf8'));
    const visit=value=>{ if(Array.isArray(value)) value.forEach(visit); else if(value && typeof value==='object') { if(typeof value.char==='string') captionText+=value.char; Object.values(value).forEach(visit); } }; visit(cues);
  } catch(error) { if(error.code!=='ENOENT') throw error; }
  const domCharacters=actualCharacters(domTexts.map(item=>item.text).join('')+captionText);
  const characters = actualCharacters(values.filter(item=>item.embedded).map(item=>item.text).join('')+(lock.card_fonts?[...domCharacters].join(''):''));
  const covered = new Set();
  for (const file of fontFiles) for (const char of coveredCharacters(await fs.readFile(file), characters)) covered.add(char);
  for (const [index, item] of values.entries()) {
    if (!item.embedded) continue;
    for (const char of actualCharacters(item.text)) if (!covered.has(char)) miss(index, char, 'cmap_missing');
    item.missing_characters = [...(missing.get(index) || new Map())].map(([char, reason]) => ({char, codepoint: codepoint(char), reason}));
    item.font_coverage = item.missing_characters.length === 0;
  }
  if (errors.length) throw new Error(errors.join('; '));
  const dom_fonts = lock.card_fonts ? {coverage:[...domCharacters].every(char=>covered.has(char)) && domTexts.every(item=>item.font_family.includes('HarnessFont_')),
    missing:[...domCharacters].filter(char=>!covered.has(char)).map(char => ({char, codepoint: codepoint(char)}))} : null;
  process.stdout.write(JSON.stringify({schema_version:1, complete:true, items:values, dom_fonts}));
} catch (error) {
  // A refused request (escaped path, external source) often surfaces later as a page error; name it first.
  if (errors.length && error.message !== errors.join('; ')) throw new Error(errors.join('; ') + '; then: ' + error.message);
  throw error;
} finally { await browser.close(); }
