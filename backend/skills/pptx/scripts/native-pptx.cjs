#!/usr/bin/env node
// Native PPTX generator. Reads a deck.json spec and emits an editable .pptx.
// Usage: node native-pptx.cjs <deck.json> <output.pptx>

const fs = require('fs');
const path = require('path');
const pptxgen = require('pptxgenjs');

// ── Palettes ──
// Each palette must pass WCAG AA for text colors against their background pairings.
// Colors are no-hash (pptxgenjs requirement).
const PALETTES = {
  midnight: {
    primary: '1E2761', secondary: 'CADCFC', accent: 'F5B700',
    background: 'FFFFFF', text: '0B1030', muted: '6B7299',
    onPrimary: 'FFFFFF', onPrimaryMuted: 'CADCFC',
  },
  coral: {
    primary: 'F96167', secondary: 'F9E795', accent: '2F3C7E',
    background: 'FFF8F3', text: '1A1A1A', muted: '7A6F6A',
    onPrimary: 'FFFFFF', onPrimaryMuted: 'FCE4E4',
  },
  forest: {
    primary: '2C5F2D', secondary: '97BC62', accent: 'D4A574',
    background: 'F5F3EC', text: '1F2A1F', muted: '6B7560',
    onPrimary: 'F5F3EC', onPrimaryMuted: 'BFD19A',
  },
  charcoal: {
    primary: '36454F', secondary: 'F2F2F2', accent: 'E63946',
    background: 'FFFFFF', text: '151A1D', muted: '6B7580',
    onPrimary: 'FFFFFF', onPrimaryMuted: 'C0C8D0',
  },
  teal: {
    primary: '028090', secondary: '00A896', accent: 'F08A4B',
    background: 'F5FAFA', text: '0A2B30', muted: '1A2B30',
    onPrimary: 'FFFFFF', onPrimaryMuted: 'B2E1E1',
  },
  berry: {
    primary: '6D2E46', secondary: 'A26769', accent: 'E4B363',
    background: 'FAF5EE', text: '2A1520', muted: '7A5F65',
    onPrimary: 'FAF5EE', onPrimaryMuted: 'D1A8AE',
  },
};

// ── Typography ──
const FONT_DEFAULTS = {
  midnight: { display: 'Fraunces', body: 'Inter' },
  coral:    { display: 'Archivo Black', body: 'Inter' },
  forest:   { display: 'Fraunces', body: 'Source Sans 3' },
  charcoal: { display: 'Inter Tight', body: 'Inter' },
  teal:     { display: 'DM Serif Display', body: 'DM Sans' },
  berry:    { display: 'Playfair Display', body: 'Lato' },
};

// ── Slide geometry (16:9 at 13.33 × 7.5 in) ──
const SLIDE_W = 13.333;
const SLIDE_H = 7.5;
const MARGIN = 1.0;
const CONTENT_W = SLIDE_W - 2 * MARGIN;
const TITLE_Y = 0.8;
const TITLE_H = 1.0;
const BODY_Y = 2.2;
const BODY_H = SLIDE_H - BODY_Y - MARGIN;

function loadDeck(jsonPath) {
  const raw = fs.readFileSync(jsonPath, 'utf8');
  const deck = JSON.parse(raw);
  const paletteName = deck.palette || 'midnight';
  const palette = PALETTES[paletteName];
  if (!palette) throw new Error(`Unknown palette: ${paletteName}. Valid: ${Object.keys(PALETTES).join(', ')}`);
  const fonts = { ...FONT_DEFAULTS[paletteName], ...(deck.fonts || {}) };
  return { deck, palette, fonts };
}

function addFullBleed(slide, color) {
  slide.addShape('rect', {
    x: 0, y: 0, w: SLIDE_W, h: SLIDE_H, fill: { color }, line: { type: 'none' },
  });
}

function addTitle(slide, text, palette, fonts, opts = {}) {
  slide.addText(text, {
    x: MARGIN, y: TITLE_Y, w: CONTENT_W, h: TITLE_H,
    fontFace: fonts.display, fontSize: 36, bold: true,
    color: opts.color || palette.text,
    align: opts.align || 'left', valign: 'top',
    paraSpaceAfter: 0,
  });
}

function addSource(slide, source, palette, fonts) {
  if (!source) return;
  slide.addText(`Source: ${source}`, {
    x: MARGIN, y: SLIDE_H - 0.4, w: CONTENT_W, h: 0.3,
    fontFace: fonts.body, fontSize: 9, color: palette.muted, italic: true,
  });
}

// ── Archetype renderers ──

function renderTitle(slide, spec, palette, fonts) {
  addFullBleed(slide, palette.primary);
  // Motif pushed mostly off-slide so it reads as a cropped disc, never intruding on text.
  slide.addShape('ellipse', {
    x: SLIDE_W - 1.8, y: -2.2, w: 4.5, h: 4.5,
    fill: { color: palette.accent, transparency: 20 }, line: { type: 'none' },
  });
  const titleBoxW = SLIDE_W - 3.5;
  const titleSize = fitFontSize(spec.title || '', titleBoxW, 54, 40);
  slide.addText(spec.title || 'Untitled Deck', {
    x: 0.75, y: 2.4, w: titleBoxW, h: 2.4,
    fontFace: fonts.display, fontSize: titleSize, bold: true, color: palette.onPrimary,
    align: 'left', valign: 'top',
  });
  if (spec.subtitle) {
    slide.addText(spec.subtitle, {
      x: 0.75, y: 5.0, w: titleBoxW, h: 0.9,
      fontFace: fonts.body, fontSize: 22, color: palette.onPrimaryMuted,
    });
  }
  if (spec.meta) {
    slide.addText(spec.meta, {
      x: 0.75, y: SLIDE_H - 0.8, w: SLIDE_W - 1.5, h: 0.4,
      fontFace: fonts.body, fontSize: 12, color: palette.onPrimaryMuted,
    });
  }
}

// Title length heuristic: long assertions need smaller type to fit two lines.
function fitFontSize(text, boxWidthInches, max, min) {
  const charsPerInchAtMax = 1.8;
  const maxChars = boxWidthInches * charsPerInchAtMax * 2;
  if (text.length <= maxChars) return max;
  return Math.max(min, Math.round(max * (maxChars / text.length)));
}

function renderSection(slide, spec, palette, fonts) {
  addFullBleed(slide, palette.secondary);
  const bigNum = String(spec.number ?? '').padStart(2, '0');
  slide.addText(bigNum, {
    x: 0.5, y: 0.8, w: SLIDE_W - 1, h: 5.5,
    fontFace: fonts.display, fontSize: 320, bold: true,
    color: palette.accent, transparency: 70,
    align: 'left', valign: 'middle',
  });
  slide.addText(spec.label || 'Section', {
    x: 0.75, y: 3, w: SLIDE_W - 1.5, h: 1.5,
    fontFace: fonts.display, fontSize: 48, bold: true, color: palette.text,
    valign: 'middle',
  });
}

function renderTwoColumn(slide, spec, palette, fonts) {
  addFullBleed(slide, palette.background);
  addTitle(slide, spec.title, palette, fonts);

  const bullets = spec.bullets || [];
  const bulletText = bullets.map((b) => ({
    text: b,
    options: { bullet: { code: '25A0' }, color: palette.text, breakLine: true },
  }));
  slide.addText(bulletText.length ? bulletText : [{ text: '' }], {
    x: MARGIN, y: BODY_Y, w: CONTENT_W * 0.45, h: BODY_H,
    fontFace: fonts.body, fontSize: 16, color: palette.text,
    paraSpaceAfter: 12, valign: 'top',
  });

  const rightX = MARGIN + CONTENT_W * 0.5;
  const rightW = CONTENT_W * 0.5;
  renderVisual(slide, spec.visual, palette, fonts, { x: rightX, y: BODY_Y, w: rightW, h: BODY_H });
  addSource(slide, spec.source, palette, fonts);
}

function renderVisual(slide, visual, palette, fonts, box) {
  if (!visual) return;
  if (visual.type === 'chart') {
    renderChart(slide, visual, palette, fonts, box);
  } else if (visual.type === 'image' && visual.src && fs.existsSync(visual.src)) {
    slide.addImage({ path: visual.src, ...box });
  } else if (visual.type === 'icons') {
    renderIconList(slide, visual.items || [], palette, fonts, box);
  }
}

function renderChart(slide, visual, palette, fonts, box) {
  const chartType = visual.chartType || 'bar';
  const categories = visual.categories || [];
  const series = (visual.series || []).map((s) => ({
    name: s.name || 'Series',
    labels: categories,
    values: s.values || [],
  }));
  slide.addChart(chartType, series, {
    ...box,
    chartColors: [palette.primary, palette.accent, palette.secondary],
    catAxisLabelFontFace: fonts.body, catAxisLabelFontSize: 11, catAxisLabelColor: palette.muted,
    valAxisLabelFontFace: fonts.body, valAxisLabelFontSize: 11, valAxisLabelColor: palette.muted,
    catAxisLineShow: false, valAxisLineShow: false, valGridLine: { style: 'none' },
    showLegend: series.length > 1, legendFontFace: fonts.body, legendFontSize: 11,
    showValue: chartType === 'bar' || chartType === 'pie',
    dataLabelFontFace: fonts.body, dataLabelFontSize: 10, dataLabelColor: palette.text,
    dataLabelPosition: chartType === 'bar' ? 'outEnd' : 'ctr',
    barGapWidthPct: 50,
  });
}

function renderIconList(slide, items, palette, fonts, box) {
  const rowH = box.h / Math.max(items.length, 1);
  items.forEach((item, i) => {
    const y = box.y + i * rowH;
    const iconSize = Math.min(rowH - 0.2, 0.9);
    slide.addShape('ellipse', {
      x: box.x, y: y + (rowH - iconSize) / 2, w: iconSize, h: iconSize,
      fill: { color: palette.primary }, line: { type: 'none' },
    });
    slide.addText(item.icon || '•', {
      x: box.x, y: y + (rowH - iconSize) / 2, w: iconSize, h: iconSize,
      fontFace: fonts.display, fontSize: 20, bold: true, color: palette.onPrimary,
      align: 'center', valign: 'middle',
    });
    slide.addText(item.label || '', {
      x: box.x + iconSize + 0.2, y, w: box.w - iconSize - 0.2, h: rowH,
      fontFace: fonts.body, fontSize: 14, color: palette.text, valign: 'middle',
    });
  });
}

function renderStatCallout(slide, spec, palette, fonts) {
  addFullBleed(slide, palette.background);
  addTitle(slide, spec.title, palette, fonts);

  const stats = (spec.stats || []).slice(0, 4);
  if (stats.length === 0) return;
  const colW = CONTENT_W / stats.length;
  // Value fontSize scales inverse to count — 2 stats fit a 96pt, 4 stats cap at 56pt.
  const valueSize = stats.length <= 2 ? 96 : stats.length === 3 ? 72 : 56;
  const valueY = 2.5;
  const valueH = 1.8;

  stats.forEach((stat, i) => {
    const x = MARGIN + i * colW;
    const color = i === 0 ? palette.accent : palette.primary;
    slide.addText(stat.value || '', {
      x, y: valueY, w: colW - 0.3, h: valueH,
      fontFace: fonts.display, fontSize: valueSize, bold: true, color,
      align: 'left', valign: 'middle',
    });
    if (stat.delta) {
      const arrow = stat.delta === 'up' ? '▲' : stat.delta === 'down' ? '▼' : '';
      if (arrow) {
        slide.addText(arrow + ' ' + (stat.deltaText || ''), {
          x, y: valueY + valueH + 0.15, w: colW - 0.3, h: 0.4,
          fontFace: fonts.body, fontSize: 14, color, bold: true, valign: 'top',
        });
      }
    }
    slide.addText(stat.label || '', {
      x, y: valueY + valueH + 0.85, w: colW - 0.3, h: 0.8,
      fontFace: fonts.body, fontSize: 13, color: palette.muted, valign: 'top',
    });
  });
  addSource(slide, spec.source, palette, fonts);
}

function renderQuote(slide, spec, palette, fonts) {
  addFullBleed(slide, palette.primary);
  // Add a subtle motif to the bottom right to avoid "text-only" look
  slide.addShape('ellipse', {
    x: SLIDE_W - 1.5, y: SLIDE_H - 1.5, w: 3, h: 3,
    fill: { color: palette.accent, transparency: 80 }, line: { type: 'none' },
  });
  slide.addText('“', {
    x: 0.6, y: 0.5, w: 2, h: 2,
    fontFace: fonts.display, fontSize: 180, bold: true, color: palette.accent,
    transparency: 30, valign: 'top',
  });
  // Add a small icon block to anchor the quote
  slide.addShape('rect', {
    x: 1.5, y: 1.5, w: 0.5, h: 0.05, fill: { color: palette.accent }, line: { type: 'none' }
  });
  slide.addText(spec.quote || '', {
    x: 1.5, y: 2, w: SLIDE_W - 3, h: 3.5,
    fontFace: fonts.display, fontSize: 34, color: palette.onPrimary,
    italic: false, valign: 'middle',
  });
  if (spec.attribution) {
    slide.addShape('rect', {
      x: 1.5, y: 5.7, w: 0.4, h: 0.06,
      fill: { color: palette.accent }, line: { type: 'none' },
    });
    slide.addText(spec.attribution, {
      x: 2, y: 5.55, w: SLIDE_W - 3, h: 0.5,
      fontFace: fonts.body, fontSize: 14, color: palette.onPrimaryMuted,
    });
  }
}

function renderGrid(slide, spec, palette, fonts) {
  addFullBleed(slide, palette.background);
  addTitle(slide, spec.title, palette, fonts);

  const items = (spec.items || []).slice(0, 6);
  const cols = items.length <= 4 ? 2 : 3;
  const rows = Math.ceil(items.length / cols);
  const cellW = CONTENT_W / cols;
  const cellH = BODY_H / rows;

  items.forEach((item, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = MARGIN + col * cellW;
    const y = BODY_Y + row * cellH;

    slide.addShape('ellipse', {
      x: x + 0.2, y: y + 0.1, w: 0.7, h: 0.7,
      fill: { color: palette.primary }, line: { type: 'none' },
    });
    slide.addText(item.icon || '•', {
      x: x + 0.2, y: y + 0.1, w: 0.7, h: 0.7,
      fontFace: fonts.display, fontSize: 18, bold: true, color: palette.onPrimary,
      align: 'center', valign: 'middle',
    });
    slide.addText(item.header || '', {
      x: x + 0.2, y: y + 0.95, w: cellW - 0.4, h: 0.5,
      fontFace: fonts.display, fontSize: 17, bold: true, color: palette.text,
    });
    slide.addText(item.body || '', {
      x: x + 0.2, y: y + 1.5, w: cellW - 0.4, h: cellH - 1.6,
      fontFace: fonts.body, fontSize: 13, color: palette.muted, valign: 'top',
    });
  });
}

function renderTimeline(slide, spec, palette, fonts) {
  addFullBleed(slide, palette.background);
  addTitle(slide, spec.title, palette, fonts);

  const steps = spec.steps || [];
  if (steps.length === 0) return;

  // Each step gets its own column; circle sits at the column center so the first/last
  // circles never hang past the margin.
  const colW = CONTENT_W / steps.length;
  const trackY = BODY_Y + 1.2;
  const firstCx = MARGIN + colW / 2;
  const lastCx = MARGIN + CONTENT_W - colW / 2;
  slide.addShape('rect', {
    x: firstCx, y: trackY, w: lastCx - firstCx, h: 0.08,
    fill: { color: palette.secondary }, line: { type: 'none' },
  });

  steps.forEach((step, i) => {
    const cx = MARGIN + colW / 2 + i * colW;
    const colLeft = MARGIN + i * colW + 0.1;
    const colInnerW = colW - 0.2;
    const isActive = step.active === true;
    const fill = isActive ? palette.accent : palette.primary;
    slide.addShape('ellipse', {
      x: cx - 0.35, y: trackY - 0.31, w: 0.7, h: 0.7,
      fill: { color: fill }, line: { color: palette.background, width: 4 },
    });
    slide.addText(String(i + 1), {
      x: cx - 0.35, y: trackY - 0.31, w: 0.7, h: 0.7,
      fontFace: fonts.display, fontSize: 20, bold: true, color: palette.onPrimary,
      align: 'center', valign: 'middle',
    });
    slide.addText(step.label || '', {
      x: colLeft, y: trackY + 0.6, w: colInnerW, h: 0.5,
      fontFace: fonts.display, fontSize: 15, bold: true, color: palette.text, align: 'center',
    });
    slide.addText(step.body || '', {
      x: colLeft, y: trackY + 1.15, w: colInnerW, h: 1.6,
      fontFace: fonts.body, fontSize: 11, color: palette.muted, align: 'center', valign: 'top',
    });
  });
}

function renderComparison(slide, spec, palette, fonts) {
  addFullBleed(slide, palette.background);
  addTitle(slide, spec.title, palette, fonts);

  const colW = CONTENT_W / 2 - 0.2;
  slide.addShape('rect', {
    x: SLIDE_W / 2 - 0.01, y: BODY_Y, w: 0.02, h: BODY_H,
    fill: { color: palette.secondary }, line: { type: 'none' },
  });

  const drawColumn = (col, x, isWinner) => {
    if (!col) return;
    slide.addText(col.header || '', {
      x, y: BODY_Y, w: colW, h: 0.6,
      fontFace: fonts.display, fontSize: 22, bold: true,
      color: isWinner ? palette.primary : palette.muted,
    });
    (col.rows || []).forEach((row, i) => {
      const symbol = isWinner ? '✓' : '–';
      slide.addText(symbol, {
        x, y: BODY_Y + 0.9 + i * 0.55, w: 0.4, h: 0.45,
        fontFace: fonts.body, fontSize: 18, bold: true,
        color: isWinner ? palette.accent : palette.muted,
      });
      slide.addText(row, {
        x: x + 0.4, y: BODY_Y + 0.9 + i * 0.55, w: colW - 0.4, h: 0.45,
        fontFace: fonts.body, fontSize: 14, color: palette.text, valign: 'middle',
      });
    });
  };

  drawColumn(spec.left, MARGIN, spec.winner === 'left');
  drawColumn(spec.right, MARGIN + colW + 0.4, spec.winner !== 'left');
}

const RENDERERS = {
  title: renderTitle,
  section: renderSection,
  'two-column': renderTwoColumn,
  'stat-callout': renderStatCallout,
  quote: renderQuote,
  grid: renderGrid,
  timeline: renderTimeline,
  comparison: renderComparison,
};

async function build(deckPath, outPath) {
  const { deck, palette, fonts } = loadDeck(deckPath);

  const pres = new pptxgen();
  pres.layout = 'LAYOUT_WIDE';
  pres.title = deck.title || 'Presentation';
  if (deck.author) pres.author = deck.author;

  const slides = deck.slides || [];
  if (slides.length === 0) throw new Error('deck.json has no slides');

  for (const spec of slides) {
    const renderer = RENDERERS[spec.archetype];
    if (!renderer) {
      console.warn(`Skipping unknown archetype: ${spec.archetype}`);
      continue;
    }
    const slide = pres.addSlide();
    renderer(slide, spec, palette, fonts);
  }

  await pres.writeFile({ fileName: outPath });
  console.log(`Wrote ${outPath} (${slides.length} slides, palette=${deck.palette || 'midnight'})`);
}

const [, , deckArg, outArg] = process.argv;
if (!deckArg || !outArg) {
  console.error('Usage: node native-pptx.cjs <deck.json> <output.pptx>');
  process.exit(1);
}
const deckPath = path.resolve(deckArg);
const outPath = path.resolve(outArg);
build(deckPath, outPath).catch((err) => {
  console.error(err);
  process.exit(1);
});
