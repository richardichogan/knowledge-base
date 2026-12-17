// Deck layouts for the Imagine theme: the slide forms of the Imagine Enterprise pack (tables, card grids,
// KPI cards, stepped tiers, roadmap, process lanes, agenda, next steps, owner columns), drawn as flowing HTML
// rather than hand-placed nodes. They support the voice: short labels, one element lit while it is spoken, and the
// whole layout scaled to fill the frame.

import { renderedTextIssue } from './visualTextFit.js';

const MIN_FIT = 0.55;
const MAX_FIT = 1.7;
const FIT_STEP = 0.05;
const TIER_STEP_PX = 79;
const ROW_MAX = 5;
const ROW_MIN = 3;

/**
 * Columns for a grid of equal items so that every row is full: up to five sit in one row, and a larger count wraps
 * only when it divides evenly (6 as 3x2, 8 as 4x2, 9 as 3x3, 10 as 5x2). A count that cannot wrap evenly stays in
 * one row and the layout shrinks to fit. A part-filled last row is never drawn.
 */
export function evenColumns(count) {
  if (count <= ROW_MAX) return Math.max(1, count);
  for (let columns = ROW_MIN; columns <= ROW_MAX; columns++) if (count % columns === 0) return columns;
  return count;
}
const DOT_FIGURES = 3;
const DOT_COUNT = 100;
const WHOLE_PERCENT = /^(\d{1,3})%$/;

function builder(document) {
  return (tag, className, text) => {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined && text !== '') element.textContent = text;
    return element;
  };
}
function mark(element, reveal) {
  element.setAttribute('data-deck-reveal', String(reveal ?? 0));
  return element;
}

export function createDeck(document, deck, options = {}) {
  const el = builder(document);
  /** Role colour and symbol: the tone class sets --node-tone, which the layout's accents (kicker, numeral, edge, icon) follow. */
  const accent = (element, value, host = element) => {
    if (value.tone) element.classList.add(`visual-tone--${value.tone}`, 'deck-toned');
    const symbol = value.icon && options.glyph ? options.glyph(value.icon) : null;
    if (symbol) {
      const disc = el('span', 'deck-icon');
      disc.append(symbol);
      host.prepend(disc);
      element.classList.add('deck-has-icon');
    }
    return element;
  };
  const optional = (parent, className, text, tag = 'p') => { if (text) parent.append(el(tag, className, text)); };
  const bullets = (items, className = 'deck-bullets') => {
    const list = el('ul', className);
    for (const item of items ?? []) list.append(el('li', '', item));
    return list;
  };
  const callout = (value, place) => {
    const box = mark(el('p', `deck-callout deck-callout--${place}`), value.reveal);
    if (value.lead) box.append(el('strong', 'deck-callout__lead', `${value.lead} `));
    box.append(document.createTextNode(value.text));
    return box;
  };
  const card = (value, className) => {
    const box = mark(el('article', `deck-card ${className}`), value.reveal);
    return box;
  };

  const layouts = {
    table() {
      const table = el('table', 'deck-table');
      const head = el('tr');
      // The focus column is the answer the table argues for, such as our offer among the alternatives.
      const focused = index => (index === deck.focusColumn ? 'deck-table__focus' : '');
      deck.columns.forEach((column, index) => head.append(el('th', focused(index), column)));
      table.appendChild(el('thead')).append(head);
      const body = table.appendChild(el('tbody'));
      for (const row of deck.rows) {
        const line = mark(el('tr'), row.reveal);
        row.cells.forEach((cell, index) => line.append(el('td', focused(index), cell)));
        body.append(line);
      }
      if (deck.columnWidths) {
        const group = el('colgroup');
        for (const width of deck.columnWidths) group.appendChild(el('col')).style.width = `${width}%`;
        table.prepend(group);
      }
      return table;
    },
    cards() {
      // Grouped columns are drawn only when every group holds the same number of cards, so the columns end level.
      // Otherwise (one group, or uneven groups) the cards sit in full rows and each takes its group's label as a kicker.
      const level = deck.groups.length > 1 && deck.groups.every(group => group.cards.length === deck.groups[0].cards.length);
      const columns = deck.direction === 'columns' && level;
      const groups = columns || deck.groups.length === 1 ? deck.groups
        : [{ label: '', cards: deck.groups.flatMap(group => group.cards.map(value => ({ ...value, kicker: value.kicker || group.label }))) }];
      const wrap = el('div', `deck-cards deck-cards--${columns ? 'columns' : 'rows'}`);
      for (const group of groups) {
        const section = el('section', 'deck-cards__group');
        optional(section, 'deck-label', group.label, 'h3');
        const grid = el('div', 'deck-cards__grid');
        grid.style.setProperty('--deck-columns', String(evenColumns(group.cards.length)));
        for (const value of group.cards) {
          const box = card(value, 'deck-card--concept');
          optional(box, /^\d+$/.test(value.kicker ?? '') ? 'deck-card__numeral' : 'deck-kicker', value.kicker);
          optional(box, 'deck-card__title', value.title, 'h4');
          optional(box, 'deck-card__detail', value.detail);
          optional(box, 'deck-card__meta', value.meta);
          grid.append(accent(box, value));
        }
        section.append(grid);
        wrap.append(section);
      }
      return wrap;
    },
    kpis() {
      const grid = el('div', 'deck-kpis');
      const count = deck.cards.length;
      grid.style.setProperty('--deck-columns', String(evenColumns(count)));
      for (const value of deck.cards) {
        const box = card(value, 'deck-card--kpi');
        box.append(el('p', 'deck-kpi__value', value.value), el('p', 'deck-kpi__label', value.label));
        optional(box, 'deck-card__meta', value.detail);
        grid.append(accent(box, value));
      }
      return grid;
    },
    tiers() {
      const row = el('div', 'deck-tiers');
      deck.cards.forEach((value, index) => {
        const box = card(value, 'deck-card--tier');
        box.style.setProperty('--deck-rise', `${index * TIER_STEP_PX}px`);
        optional(box, 'deck-kicker', value.kicker);
        optional(box, 'deck-tier__title', value.title, 'h4');
        optional(box, 'deck-tier__audience', value.meta);
        optional(box, 'deck-tier__detail', value.detail);
        row.append(accent(box, value));
      });
      return row;
    },
    roadmap() {
      const grid = el('div', 'deck-roadmap');
      grid.style.setProperty('--deck-columns', String(deck.phases.length));
      deck.phases.forEach((phase, index) => {
        const head = mark(el('header', 'deck-roadmap__phase'), phase.reveal);
        head.style.gridColumn = String(index + 1);
        head.append(el('strong', '', phase.title));
        if (phase.period) head.append(el('span', '', phase.period));
        const column = mark(el('div', 'deck-roadmap__column'), phase.reveal);
        column.style.gridColumn = String(index + 1);
        column.style.gridRow = `2 / span ${deck.lanes.length * 2}`;
        grid.append(head, column);
      });
      deck.lanes.forEach((lane, laneIndex) => {
        const band = el('h4', 'deck-roadmap__lane', lane.label);
        band.style.gridRow = String(2 + laneIndex * 2);
        grid.append(band);
        lane.cells.forEach((items, index) => {
          const cell = mark(bullets(items, 'deck-bullets deck-roadmap__cell'), deck.phases[index]?.reveal);
          cell.style.gridColumn = String(index + 1);
          cell.style.gridRow = String(3 + laneIndex * 2);
          grid.append(cell);
        });
      });
      return grid;
    },
    lanes() {
      const grid = el('div', 'deck-lanes');
      grid.style.setProperty('--deck-columns', String(deck.steps.length));
      deck.steps.forEach((step, index) => {
        const head = mark(el('header', 'deck-lanes__step'), step.reveal);
        head.style.gridColumn = String(index + 2);
        optional(head, 'deck-kicker', step.kicker);
        head.append(el('h4', 'deck-lanes__title', step.title));
        grid.append(head);
      });
      deck.lanes.forEach((lane, laneIndex) => {
        const row = String(laneIndex + 2);
        const band = el('div', 'deck-lanes__band');
        band.style.gridRow = row;
        const label = el('h4', 'deck-lanes__label', lane.label);
        label.style.gridRow = row;
        grid.append(band, label);
        lane.cells.forEach((items, index) => {
          // A lane with nothing to say at a step leaves a gap rather than an empty card.
          const linked = index > 0 && lane.cells[index - 1]?.length;
          const cell = mark(el('div', items.length ? `deck-card deck-lanes__cell${linked ? ' deck-lanes__cell--linked' : ''}` : 'deck-lanes__cell deck-lanes__cell--empty'), deck.steps[index]?.reveal);
          cell.style.gridColumn = String(index + 2);
          cell.style.gridRow = row;
          cell.append(bullets(items));
          grid.append(cell);
        });
      });
      return grid;
    },
    agenda() {
      const panel = el('div', 'deck-panel deck-panel--outlined deck-agenda');
      for (const entry of deck.entries) {
        const row = mark(el('div', 'deck-agenda__row'), entry.reveal);
        row.append(el('p', 'deck-agenda__time', entry.time));
        const body = el('div', 'deck-agenda__body');
        body.append(el('p', 'deck-agenda__title', entry.title));
        optional(body, 'deck-agenda__note', entry.note);
        row.append(body);
        panel.append(row);
      }
      return panel;
    },
    steps() {
      const wrap = el('div', `deck-steps${deck.aside ? ' deck-steps--aside' : ''}`);
      const main = el('section', 'deck-panel deck-panel--outlined');
      optional(main, 'deck-panel__title', deck.heading, 'h3');
      deck.steps.forEach((step, index) => {
        const row = mark(el('div', 'deck-steps__row'), step.reveal);
        row.append(el('span', 'deck-steps__number', String(index + 1).padStart(2, '0')), el('p', 'deck-steps__text', step.text));
        main.append(row);
      });
      wrap.append(main);
      if (deck.aside) {
        const aside = mark(el('section', 'deck-panel'), deck.aside.reveal);
        optional(aside, 'deck-panel__title', deck.aside.title, 'h3');
        aside.append(bullets(deck.aside.bullets, 'deck-bullets deck-bullets--large'));
        wrap.append(aside);
      }
      return wrap;
    },
    columns() {
      const wrap = el('div', 'deck-columns');
      wrap.style.setProperty('--deck-columns', String(evenColumns(deck.panels.length)));
      for (const value of deck.panels) {
        const panel = mark(el('section', 'deck-panel deck-panel--outlined'), value.reveal);
        optional(panel, 'deck-panel__title', value.title, 'h3');
        optional(panel, 'deck-panel__meta', value.meta);
        if (value.bullets?.length) panel.append(bullets(value.bullets, 'deck-bullets deck-bullets--large'));
        wrap.append(accent(panel, value));
      }
      return wrap;
    },
    statement() {
      const wrap = el('div', 'deck-statement');
      optional(wrap, 'deck-kicker', deck.kicker);
      const line = el('p', 'deck-statement__text');
      const marks = (deck.marks ?? []).map(mark => ({ ...mark, start: deck.text.indexOf(mark.phrase) }))
        .filter(mark => mark.start >= 0).sort((a, b) => a.start - b.start);
      let cursor = 0;
      for (const item of marks) {
        if (item.start < cursor) continue;
        line.append(document.createTextNode(deck.text.slice(cursor, item.start)));
        line.append(mark(el('span', 'deck-statement__mark', item.phrase), item.reveal));
        cursor = item.start + item.phrase.length;
      }
      line.append(document.createTextNode(deck.text.slice(cursor)));
      wrap.append(line);
      optional(wrap, 'deck-statement__detail', deck.detail);
      return wrap;
    },
    contrast() {
      // Two flat sides joined by the same solid arrow the process layouts use; both sides list their points alike.
      const wrap = el('div', 'deck-contrast');
      deck.sides.forEach((value, index) => {
        const side = mark(el('section', `deck-contrast__side deck-contrast__side--${index ? 'to' : 'from'}`), value.reveal);
        optional(side, 'deck-kicker', value.kicker);
        side.append(el('h4', 'deck-contrast__title', value.title));
        if (value.points.length) side.append(bullets(value.points, 'deck-bullets deck-bullets--large'));
        if (index) wrap.append(mark(el('span', 'deck-contrast__arrow deck-arrow'), value.reveal));
        wrap.append(accent(side, value));
      });
      return wrap;
    },
    stack() {
      // Listed base first, drawn base at the bottom, so the stack is built upwards as it is described. Every layer
      // shares one grid so the pills, connector rules and details line up down the slide.
      const wrap = el('div', 'deck-stack');
      deck.layers.forEach(value => {
        const layer = mark(el('section', 'deck-stack__layer'), value.reveal);
        const pill = el('div', 'deck-stack__pill');
        pill.append(el('h4', 'deck-stack__title', value.title));
        const words = el('div', 'deck-stack__words');
        optional(words, 'deck-kicker', value.kicker);
        optional(words, 'deck-stack__detail', value.detail);
        layer.append(pill, el('span', 'deck-stack__rule'), words);
        wrap.prepend(accent(layer, value, pill));
      });
      return wrap;
    },
    stages() {
      const row = el('div', 'deck-stages');
      row.style.setProperty('--deck-columns', String(deck.stages.length));
      deck.stages.forEach((value, index) => {
        const stage = mark(el('section', `deck-stage${index ? ' deck-stage--linked' : ''}`), value.reveal);
        // The same header and arrow as a lanes step: a numbered kicker over the stage name, the arrow between the cards.
        const head = el('header', 'deck-stage__head');
        head.append(el('p', 'deck-kicker', `Step ${index + 1}`), el('h3', 'deck-stage__title', value.title));
        stage.append(head);
        const box = el('article', 'deck-card deck-stage__card');
        box.append(el('h4', 'deck-stage__heading', value.heading));
        if (value.bullets.length) box.append(bullets(value.bullets, 'deck-bullets deck-stage__bullets'));
        if (value.footer) {
          const footer = el('footer', 'deck-stage__footer');
          footer.append(el('p', 'deck-stage__footer-label', value.footer.label), el('p', 'deck-stage__footer-text', value.footer.text));
          box.append(footer);
        }
        stage.append(box);
        row.append(accent(stage, value, box));
      });
      return row;
    },
    photos() {
      const strip = el('div', 'deck-photos');
      for (const value of deck.images) {
        const frame = mark(el('figure', 'deck-photo'), value.reveal);
        const picture = el('img');
        picture.src = options.library?.[value.image] ?? '';
        picture.alt = '';
        frame.append(picture);
        strip.append(frame);
      }
      return strip;
    },
    split() {
      const wrap = el('div', 'deck-split');
      optional(wrap, 'deck-split__detail', deck.detail);
      return wrap;
    },
    figures() {
      const row = el('div', 'deck-figures');
      const count = deck.figures.length;
      row.style.setProperty('--deck-columns', String(evenColumns(count)));
      for (const value of deck.figures) {
        const box = mark(el('div', 'deck-figure'), value.reveal);
        box.append(el('p', 'deck-figure__value', value.value), el('p', 'deck-figure__label', value.label));
        // A whole percentage among a few figures is also shown as a share of a ten-by-ten grid, as the master deck does.
        const share = count <= DOT_FIGURES ? Number(WHOLE_PERCENT.exec(value.value.trim())?.[1] ?? Number.NaN) : Number.NaN;
        if (share >= 0 && share <= DOT_COUNT) {
          const dots = el('div', 'deck-figure__dots');
          for (let index = 0; index < DOT_COUNT; index++) dots.append(el('i', index < share ? 'deck-figure__dot--on' : ''));
          box.append(dots);
        }
        row.append(box);
      }
      return row;
    },
    icons() {
      const grid = el('div', 'deck-icons');
      const count = deck.items.length;
      const columns = evenColumns(count);
      grid.style.setProperty('--deck-columns', String(columns));
      deck.items.forEach((value, index) => {
        const item = mark(el('section', `deck-icons__item${index % columns ? '' : ' deck-icons__item--first'}`), value.reveal);
        item.append(el('h4', 'deck-icons__title', value.title));
        optional(item, 'deck-icons__detail', value.detail);
        grid.append(accent(item, value));
      });
      return grid;
    },
    matrix() {
      const wrap = el('div', 'deck-matrix');
      const y = el('div', 'deck-matrix__y');
      y.append(el('span', 'deck-matrix__end', deck.yAxis.high), el('strong', 'deck-matrix__axis', deck.yAxis.label), el('span', 'deck-matrix__end', deck.yAxis.low));
      const grid = el('div', 'deck-matrix__grid');
      for (const value of deck.quadrants) {
        const cell = mark(el('section', `deck-card deck-matrix__cell${value.focus ? ' deck-matrix__cell--focus' : ''}`), value.reveal);
        cell.append(el('h4', 'deck-matrix__title', value.title));
        optional(cell, 'deck-card__detail', value.detail);
        grid.append(accent(cell, value));
      }
      const x = el('div', 'deck-matrix__x');
      x.append(el('span', 'deck-matrix__end', deck.xAxis.low), el('strong', 'deck-matrix__axis', deck.xAxis.label), el('span', 'deck-matrix__end', deck.xAxis.high));
      wrap.append(y, grid, x);
      return wrap;
    },
  };

  const root = el('div', `deck deck--${deck.layout}`);
  const fit = el('div', 'deck__fit');
  optional(fit, 'deck-intro', deck.intro);
  if (deck.callout && deck.callout.place !== 'bottom') fit.append(callout(deck.callout, 'top'));
  fit.append(layouts[deck.layout]());
  if (deck.callout && deck.callout.place === 'bottom') fit.append(callout(deck.callout, 'bottom'));
  if (deck.footnote) fit.append(callout(deck.footnote, 'bottom'));
  root.append(fit);
  return root;
}

/** The picture panel of a split slide: it sits on the slide itself, beside the header, rather than inside the scaled layout.
 * Pictures come from the brand pack's library; without one the panel stays empty. */
export function createDeckPanel(document, deck, library = {}) {
  if (deck.layout !== 'split') return null;
  const panel = document.createElement('figure');
  panel.className = 'deck-split-panel';
  const picture = document.createElement('img');
  picture.src = library[deck.image] ?? '';
  picture.alt = '';
  panel.append(picture);
  return panel;
}

/**
 * Scales the layout to the frame: a sparse slide grows to fill it and an over-full one shrinks instead of clipping.
 * Zoom changes the wrap width as well as the size, so the largest zoom that still fits is found by measuring.
 */
export function fitDeck(root) {
  const fit = root.firstElementChild;
  if (!fit) return;
  const available = root.getBoundingClientRect();
  if (!available.width || !available.height) { fit.style.zoom = ''; return; }
  // The biggest zoom that fits the height can leave fixed-width or many-column content wider than the slide.
  const spillsSideways = () => Array.from(fit.querySelectorAll('*')).some(item => {
    const box = item.getBoundingClientRect();
    return box.width && (box.left < available.left - 1 || box.right > available.right + 1);
  });
  // Keep the pack's full rows and its designed label size. If a row cannot fit at that size,
  // try fewer equal columns before ever accepting a split word or shrinking a label further.
  const grid = fit.querySelector('.deck-icons, .deck-cards--rows .deck-cards__grid');
  const count = grid?.children.length ?? 0;
  const initial = evenColumns(count);
  const columns = [initial];
  if (grid) for (let n = initial - 1; n >= 1; n--) if (count % n === 0) columns.push(n);
  const min = root.matches('.deck--cards, .deck--icons') ? 1 : MIN_FIT;
  // Prefer a layout that also stays inside the slide's width; fall back to the height-only fit rather than fail.
  for (const containWidth of [true, false]) {
    for (const n of columns) {
      if (grid) {
        grid.style.setProperty('--deck-columns', String(n));
        if (grid.classList.contains('deck-icons')) Array.from(grid.children).forEach((item, index) =>
          item.classList.toggle('deck-icons__item--first', index % n === 0));
      }
      for (let tick = Math.round(MAX_FIT / FIT_STEP); tick >= Math.round(min / FIT_STEP); tick--) {
        fit.style.zoom = (tick * FIT_STEP).toFixed(2);
        if (fit.getBoundingClientRect().height > available.height + 0.5) continue;
        if (containWidth && spillsSideways()) continue;
        if (!renderedTextIssue(fit, { checkFrame: false })) { delete root.dataset.fitIssue; return; }
      }
    }
  }
  root.dataset.fitIssue = renderedTextIssue(fit, { checkFrame: false }) || 'The layout is too tall at its minimum readable size.';
}

/** Shows what has been reached, lights the element being spoken and lets the earlier ones step back. */
export function setDeckReveals(root, revealed, focus = true) {
  const elements = [...root.querySelectorAll('[data-deck-reveal]')];
  const step = element => Number(element.getAttribute('data-deck-reveal'));
  const current = Math.max(0, ...elements.map(step).filter(value => value <= revealed));
  // A still preview shows the finished slide whole; only a live build dims what has already been said.
  const focusing = focus && current > 0 && elements.some(element => step(element) < current);
  root.classList.toggle('deck--focusing', focusing);
  for (const element of elements) {
    const on = step(element) <= revealed;
    element.classList.toggle('deck-on', on);
    element.classList.toggle('deck-current', on && current > 0 && step(element) === current);
    element.setAttribute('aria-hidden', String(!on));
  }
}
