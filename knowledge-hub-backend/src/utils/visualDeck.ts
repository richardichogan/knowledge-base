// Deck layouts of the Imagine theme: structured slide content (tables, card grids, KPI cards, stepped tiers, roadmap,
// process lanes, agenda, next steps, owner columns) that the renderer lays out the way the IBM Imagine Enterprise pack
// does. The same file lives in knowledge-hub-backend/src/utils and athena-desktop/src, so the editor, the designer and
// the Desktop output accept exactly the same content. Only the type import below differs between the two copies.
import type { VisualDeck, VisualDeckAccent, VisualDeckImage, VisualDeckSurface, VisualDeckAxis, VisualDeckCard, VisualDeckFrame, VisualDeckLane, VisualDeckNote, VisualDeckSide, VisualDeckStage } from '../types/visualComposition.js';

export const VISUAL_DECK_LAYOUTS = ['table', 'cards', 'kpis', 'tiers', 'roadmap', 'lanes', 'agenda', 'steps', 'columns', 'statement', 'contrast', 'stack', 'matrix', 'photos', 'split', 'figures', 'icons', 'stages'] as const;
const DECK_TONES = ['teal', 'blue', 'purple', 'neutral', 'warning', 'success'] as const;
const DECK_ICONS = ['person', 'worker', 'document', 'check', 'system', 'arrow', 'boundary', 'clock', 'quality', 'coin', 'gauge'] as const;
/** The bundled pictures of the Imagine master deck (assets/visualLibrary.js) and what each shows. */
export const DECK_IMAGES = {
  workshop: 'a consultant leading a workshop at a whiteboard with sticky notes',
  operations: 'an operations desk with many monitors, seen from above',
  pairing: 'two colleagues working together at laptops',
  conversation: 'a professional explaining an idea in conversation',
  'data-centre': 'an engineer at server racks in a data centre',
  'ev-charging': 'an electric vehicle being charged',
  connections: 'wooden spools joined by blue thread: connected systems',
  blocks: 'blue cubes assembling on a grey base: building blocks',
  lattice: 'a blue platform layer feeding a lattice above a blue foundation: orchestration',
  platform: 'blue-edged platform slabs carrying small modules',
} as const;
const DECK_IMAGE_KEYS = Object.keys(DECK_IMAGES) as VisualDeckImage[];
/** Which layouts may sit on the master deck's dark stage (black under a blue header band) or its solid blue stage. */
const SURFACE_LAYOUTS: Record<VisualDeckSurface, readonly string[]> = { dark: ['icons', 'figures', 'columns', 'statement'], blue: ['figures', 'statement'] };
export type VisualDeckLayout = typeof VISUAL_DECK_LAYOUTS[number];
/** The slide supports the voice: short labels the narration expands on. Above this a layout stops being glanceable. */
export const VISUAL_DECK_MAX_WORDS = 80;

const LIMIT = {
  short: 60, title: 140, text: 320, intro: 420, marks: 3, points: 4, minLayers: 2, layers: 5, quadrants: 4,
  tableColumns: 6, tableRows: 10, groups: 4, groupCards: 6, cards: 9, kpis: 8, minTiers: 2, tiers: 4,
  minColumns: 2, phases: 5, lanes: 4, bullets: 8, entries: 10, steps: 8, panels: 4, percent: 100,
  photos: 4, figures: 6, minIcons: 3, icons: 6, minStages: 2, stages: 4,
};

/** What each layout is for and the exact shape it takes; read by the visual designer and by Athena's edit tools. */
export const VISUAL_DECK_GUIDE = {
  rule: 'composition.deck replaces nodes and links (leave both as []) and is only valid on Imagine-theme scenes. It supports the voice: short labels the narration expands on, never sentences lifted from it. Every row, card, phase, step, stage, entry, panel, side, layer and quadrant carries "reveal": 0 to show with the scene, or the number of the spoken item that brings it in; the element being spoken is lit and the earlier ones step back. Cards, KPI cards, tier cards, stages, panels, sides, layers and quadrants may set "tone" (purple people and human judgement, blue AI and technology, teal specialist agents, success controls and outcomes, warning a gap, neutral automation) and "icon" (person, worker, document, check, system, arrow, boundary, clock, quality, coin, gauge). Optional on any layout: "intro" (one short lead line), "callout" {lead,text,reveal,place:"top"|"bottom"} and "footnote" {lead,text,reveal}: use a bottom callout or footnote as the slide\'s "so what". A lead is a short label of one to four words, never the start of the sentence in text: in a top callout it runs straight into the text, so end it with a colon ("Everyone:"); in a bottom band or footnote it sits on its own line, so leave the colon off. Use "" when no label is needed. EVEN GRIDS: the renderer never draws a part-filled row, so give a grid 2, 3, 4, 5, 6, 8, 9 or 10 parallel items, never 7; with direction "columns" every group must hold the same number of cards. NO MARKERS: listed points are plain short phrases told apart by size and spacing; never start one with a bullet, dash, number or symbol. SAY WHAT IT IS: a label, callout or footnote states what something is or does, never only what it is not ("Delivered as an engineered service", never "Not an installed product"). Optional "surface" on icons, figures, columns and statement: "dark" puts the slide on the master deck\'s black stage under a blue header band; "blue" (figures and statement only) on its solid blue stage. Use a dark or blue surface for a moment of emphasis, at most once per section.',
  photos: `{"layout":"photos","images":[{"image":"workshop","reveal":0},{"image":"operations","reveal":1},{"image":"pairing","reveal":2},{"image":"conversation","reveal":3}]} — the scene title set large as a statement over a strip of exactly four pictures. For a line about people and work, never for data. Pictures: ${Object.entries(DECK_IMAGES).map(([key, shows]) => `${key} (${shows})`).join('; ')}. Choose only pictures that suit the narration; never use one twice in a scene.`,
  split: '{"layout":"split","image":"lattice","detail":"One short supporting line"} — the scene title set large on the left with one picture from the same library on a black panel at the right. A chapter moment, a demo or a single idea worth a pause.',
  figures: '{"layout":"figures","figures":[{"value":"87%","label":"are increasing AI budgets","reveal":1},{"value":"28%","label":"report strong ROI","reveal":2}]} — 1–6 very large figures, each with a short label; a whole percentage among one to three figures is also drawn as a ten-by-ten dot grid. Only figures the narration states. Prefer this over kpis when the numbers are the point.',
  icons: '{"layout":"icons","items":[{"icon":"document","title":"Context","detail":"Permission-aware business data","reveal":1}]} — 3–6 items, each an icon over a title and a short detail, divided by thin blue rules; three sit in one row, more form a grid. Parallel ideas that deserve a symbol.',
  statement: '{"layout":"statement","kicker":"The principle","text":"A prompt is not a security boundary","detail":"","marks":[{"phrase":"not a security boundary","reveal":1}]} — one sentence set very large, with up to three exact phrases highlighted as they are spoken. The single line the audience must remember.',
  contrast: '{"layout":"contrast","sides":[{"kicker":"Client challenges","title":"Isolated automations","points":["Own security","Own governance"],"tone":"neutral","icon":"system","reveal":1},{"kicker":"How we respond","title":"One governed workforce","points":["Shared controls"],"tone":"blue","icon":"worker","reveal":2}]} — exactly two sides joined by an arrow: the first is the problem or what is left behind, the second the response or what replaces it. Challenges and responses, before and after, assumption and reality.',
  stack: '{"layout":"stack","layers":[{"kicker":"Foundation","title":"Identity and security","detail":"Entra, Purview, Defender","tone":"success","icon":"boundary","reveal":1}]} — 2–5 flat layers listed base first and built upwards: each title sits in a pill on the left, joined by a thin rule to its detail on the right. An architecture, a platform or anything that rests on something else.',
  stages: '{"layout":"stages","stages":[{"title":"Qualify","heading":"Find the beachhead","bullets":["Focus on one priority process"],"footer":{"label":"Key move","text":"Frame the outcome, not the platform"},"reveal":1}]} — 2–4 stages left to right joined by arrows: each stage name above a card with a bold heading, up to four short bullets and an optional labelled footer (the key move). A sales motion, an engagement or a delivery journey where each stage has its own actions.',
  matrix: '{"layout":"matrix","xAxis":{"label":"Consequence if it fails","low":"Manageable","high":"Severe"},"yAxis":{"label":"Measurability","low":"Unclear","high":"Clear"},"quadrants":[{"title":"Start here","detail":"","tone":"success","reveal":1,"focus":true},{"title":"Later","detail":"","reveal":2},{"title":"Avoid","detail":"","reveal":2},{"title":"Not yet","detail":"","reveal":2}]} — a 2x2: exactly four quadrants in the order top-left, top-right, bottom-left, bottom-right, at most one with "focus":true. Only when the narration really sorts things on two dimensions.',
  table: '{"layout":"table","columns":["Term","What it means"],"columnWidths":[32,68],"focusColumn":1,"rows":[{"cells":["Agent","A bounded capability"],"reveal":1}]} — 2–4 columns and at most 5 rows of short phrases; the first column is the bold row heading. Optional "focusColumn" (1 or more) highlights one column as the answer, such as our offer among the alternatives. Things compared on the same attributes.',
  cards: '{"layout":"cards","direction":"rows","groups":[{"label":"","cards":[{"kicker":"01","title":"Named owner","detail":"","meta":"","tone":"purple","icon":"person","reveal":1}]}]} — a numeric kicker becomes a large numeral. direction "rows" puts up to three cards across; "columns" gives each labelled group its own column. Three or four parallel ideas; prefer three.',
  kpis: '{"layout":"kpis","cards":[{"value":"500","label":"Badges earned","detail":"by 31 Mar 2027","reveal":1}]} — large figures. Only figures the narration states.',
  tiers: '{"layout":"tiers","cards":[{"kicker":"Tier 1","title":"Foundation","meta":"","detail":"","reveal":1}]} — 2–4 cards rising left to right. Levels, maturity, earned progression.',
  roadmap: '{"layout":"roadmap","phases":[{"title":"Phase 1 · Enable","period":"January","reveal":1}],"lanes":[{"label":"GTM","cells":[["short bullet"]]}]} — 2–5 chevron phases; each lane has one short bullet list per phase. Work across time.',
  lanes: '{"layout":"lanes","steps":[{"kicker":"Step 1","title":"Design","reveal":1}],"lanes":[{"label":"People","cells":[["short bullet"]]}]} — 2–5 chevron-linked steps; each lane has one short bullet list per step. A process seen from two or more perspectives.',
  agenda: '{"layout":"agenda","entries":[{"time":"01","title":"The customer problem","note":"","reveal":1}]} — a running order; "time" may be a time or a number.',
  steps: '{"layout":"steps","heading":"Next steps","steps":[{"text":"Run a focused workshop","reveal":1}],"aside":{"title":"Ask","bullets":["Who owns the outcome?"],"reveal":2}} — numbered actions with an optional companion panel.',
  columns: '{"layout":"columns","panels":[{"title":"IBM","meta":"Expertise and delivery","bullets":["Process engineering"],"tone":"purple","icon":"person","reveal":1}]} — 2–4 outlined panels side by side. Parties or workstreams and what each brings.',
} as const;

type Fields = Record<string, unknown>;

export function parseVisualDeck(value: unknown, reveals: number): VisualDeck {
  const fields = (raw: unknown, label: string): Fields => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`Invalid deck ${label}: it must be an object.`);
    return raw as Fields;
  };
  const text = (raw: unknown, limit: number, label: string, empty = false): string => {
    if (raw === undefined && empty) return '';
    if (typeof raw !== 'string') throw new Error(`Invalid deck ${label}: it must be text.`);
    if (raw.length > limit) throw new Error(`Invalid deck ${label}: ${raw.length} characters is over the ${limit}-character limit. Shorten it or split the slide.`);
    if (!empty && !raw.trim()) throw new Error(`Invalid deck ${label}: it must not be empty.`);
    return raw;
  };
  const list = (raw: unknown, min: number, max: number, label: string): unknown[] => {
    if (!Array.isArray(raw) || raw.length < min || raw.length > max) throw new Error(`Invalid deck ${label}: use ${min}–${max} entries.`);
    return raw;
  };
  const step = (raw: unknown, label: string): number => {
    if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0 || raw > reveals) throw new Error(`Invalid deck ${label} reveal: use a whole number 0–${reveals}.`);
    return raw;
  };
  const bullets = (raw: unknown, min: number, label: string): string[] => list(raw, min, LIMIT.bullets, label).map(item => text(item, LIMIT.text, label));
  const note = (raw: unknown, label: string, placed: boolean): VisualDeckNote => {
    const data = fields(raw, label);
    const place = data['place'];
    if (place !== undefined && (!placed || place !== 'top' && place !== 'bottom')) throw new Error(`Invalid deck ${label} place: use "top" or "bottom" on a callout.`);
    return { lead: text(data['lead'], LIMIT.short, `${label} lead`, true), text: text(data['text'], LIMIT.text, `${label} text`),
      reveal: step(data['reveal'], label), ...(place === undefined ? {} : { place: place as 'top' | 'bottom' }) };
  };
  const accent = (data: Fields, label: string): VisualDeckAccent => {
    const tone = DECK_TONES.find(item => item === data['tone']), icon = DECK_ICONS.find(item => item === data['icon']);
    if (data['tone'] !== undefined && !tone) throw new Error(`Invalid deck ${label} tone. Use ${DECK_TONES.join(', ')}.`);
    if (data['icon'] !== undefined && data['icon'] !== '' && !icon) throw new Error(`Invalid deck ${label} icon. Use ${DECK_ICONS.join(', ')}.`);
    return { ...(tone ? { tone } : {}), ...(icon ? { icon } : {}) };
  };
  const card = (raw: unknown): VisualDeckCard => {
    const data = fields(raw, 'card');
    return { ...accent(data, 'card'), kicker: text(data['kicker'], LIMIT.short, 'card kicker', true), title: text(data['title'], LIMIT.title, 'card title'),
      detail: text(data['detail'], LIMIT.text, 'card detail', true), meta: text(data['meta'], LIMIT.title, 'card meta', true), reveal: step(data['reveal'], 'card') };
  };
  const lanes = (raw: unknown, columns: number): VisualDeckLane[] => list(raw, 1, LIMIT.lanes, 'lanes').map(item => {
    const data = fields(item, 'lane');
    const cells = list(data['cells'], columns, columns, 'lane cells (one bullet list per column)').map(cell => bullets(cell, 0, 'lane bullets'));
    return { label: text(data['label'], LIMIT.short, 'lane label'), cells };
  });

  const image = (raw: unknown, label: string): VisualDeckImage => {
    const key = DECK_IMAGE_KEYS.find(item => item === raw);
    if (!key) throw new Error(`Invalid deck ${label}. Use one of the bundled pictures: ${DECK_IMAGE_KEYS.join(', ')}.`);
    return key;
  };

  const data = fields(value, 'layout');
  const layout = VISUAL_DECK_LAYOUTS.find(item => item === data['layout']);
  if (!layout) throw new Error(`Invalid deck layout. Use ${VISUAL_DECK_LAYOUTS.join(', ')}.`);
  const surface = (['dark', 'blue'] as const).find(item => item === data['surface']);
  if (data['surface'] !== undefined && (!surface || !SURFACE_LAYOUTS[surface].includes(layout))) {
    throw new Error(`Invalid deck surface: "dark" suits ${SURFACE_LAYOUTS.dark.join(', ')}; "blue" suits ${SURFACE_LAYOUTS.blue.join(', ')}. Leave it out otherwise.`);
  }
  const frame: VisualDeckFrame = {
    ...(surface ? { surface } : {}),
    ...(data['intro'] === undefined || data['intro'] === '' ? {} : { intro: text(data['intro'], LIMIT.intro, 'intro') }),
    ...(data['callout'] === undefined ? {} : { callout: note(data['callout'], 'callout', true) }),
    ...(data['footnote'] === undefined ? {} : { footnote: note(data['footnote'], 'footnote', false) }),
  };
  const body = ((): VisualDeck => {
    if (layout === 'table') {
      const columns = list(data['columns'], LIMIT.minColumns, LIMIT.tableColumns, 'table columns').map(item => text(item, LIMIT.short, 'column heading'));
      const widths = data['columnWidths'] === undefined ? undefined : list(data['columnWidths'], columns.length, columns.length, 'column widths').map(item => {
        if (typeof item !== 'number' || !Number.isFinite(item) || item <= 0 || item > LIMIT.percent) throw new Error('Invalid deck column width: use percentages.');
        return item;
      });
      if (widths && Math.round(widths.reduce((total, width) => total + width, 0)) !== LIMIT.percent) throw new Error('Invalid deck column widths: they must add up to 100.');
      const focus = data['focusColumn'];
      if (focus !== undefined && (typeof focus !== 'number' || !Number.isInteger(focus) || focus < 1 || focus >= columns.length)) {
        throw new Error(`Invalid deck table focusColumn: use a column number 1–${columns.length - 1}; the first column (0) holds the row headings.`);
      }
      const rows = list(data['rows'], 1, LIMIT.tableRows, 'table rows').map(item => {
        const row = fields(item, 'table row');
        return { cells: list(row['cells'], columns.length, columns.length, 'table row cells (one per column)').map(cell => text(cell, LIMIT.text, 'table cell', true)),
          reveal: step(row['reveal'], 'table row') };
      });
      return { ...frame, layout, columns, ...(widths ? { columnWidths: widths } : {}), ...(focus === undefined ? {} : { focusColumn: focus as number }), rows };
    }
    if (layout === 'stages') {
      return { ...frame, layout, stages: list(data['stages'], LIMIT.minStages, LIMIT.stages, 'stages').map((item): VisualDeckStage => {
        const entry = fields(item, 'stage');
        const footer = entry['footer'] === undefined ? undefined : fields(entry['footer'], 'stage footer');
        return { ...accent(entry, 'stage'), title: text(entry['title'], LIMIT.short, 'stage title'), heading: text(entry['heading'], LIMIT.title, 'stage heading', true),
          bullets: list(entry['bullets'] ?? [], 0, LIMIT.points, 'stage bullets').map(point => text(point, LIMIT.title, 'stage bullet')),
          ...(footer ? { footer: { label: text(footer['label'], LIMIT.short, 'stage footer label', true), text: text(footer['text'], LIMIT.title, 'stage footer text') } } : {}),
          reveal: step(entry['reveal'], 'stage') };
      }) };
    }
    if (layout === 'cards') {
      const direction = data['direction'] === 'columns' ? 'columns' : 'rows';
      if (data['direction'] !== undefined && data['direction'] !== 'rows' && data['direction'] !== 'columns') throw new Error('Invalid deck card direction: use "rows" or "columns".');
      const groups = list(data['groups'], 1, LIMIT.groups, 'card groups').map(item => {
        const group = fields(item, 'card group');
        return { label: text(group['label'], LIMIT.title, 'card group label', true), cards: list(group['cards'], 1, LIMIT.groupCards, 'cards in a group').map(card) };
      });
      if (groups.reduce((total, group) => total + group.cards.length, 0) > LIMIT.cards) throw new Error(`Invalid deck cards: at most ${LIMIT.cards} cards fit one slide. Split it.`);
      return { ...frame, layout, direction, groups };
    }
    if (layout === 'kpis') {
      return { ...frame, layout, cards: list(data['cards'], 1, LIMIT.kpis, 'KPI cards').map(item => {
        const kpi = fields(item, 'KPI card');
        return { ...accent(kpi, 'KPI card'), value: text(kpi['value'], LIMIT.short, 'KPI value'), label: text(kpi['label'], LIMIT.title, 'KPI label'),
          detail: text(kpi['detail'], LIMIT.title, 'KPI detail', true), reveal: step(kpi['reveal'], 'KPI card') };
      }) };
    }
    if (layout === 'tiers') return { ...frame, layout, cards: list(data['cards'], LIMIT.minTiers, LIMIT.tiers, 'tier cards').map(card) };
    if (layout === 'roadmap') {
      const phases = list(data['phases'], LIMIT.minColumns, LIMIT.phases, 'roadmap phases').map(item => {
        const phase = fields(item, 'roadmap phase');
        return { title: text(phase['title'], LIMIT.title, 'phase title'), period: text(phase['period'], LIMIT.short, 'phase period', true), reveal: step(phase['reveal'], 'roadmap phase') };
      });
      return { ...frame, layout, phases, lanes: lanes(data['lanes'], phases.length) };
    }
    if (layout === 'lanes') {
      const steps = list(data['steps'], LIMIT.minColumns, LIMIT.phases, 'process steps').map(item => {
        const entry = fields(item, 'process step');
        return { kicker: text(entry['kicker'], LIMIT.short, 'step kicker', true), title: text(entry['title'], LIMIT.title, 'step title'), reveal: step(entry['reveal'], 'process step') };
      });
      return { ...frame, layout, steps, lanes: lanes(data['lanes'], steps.length) };
    }
    if (layout === 'agenda') {
      return { ...frame, layout, entries: list(data['entries'], 1, LIMIT.entries, 'agenda entries').map(item => {
        const entry = fields(item, 'agenda entry');
        return { time: text(entry['time'], LIMIT.short, 'agenda time'), title: text(entry['title'], LIMIT.title, 'agenda title'),
          note: text(entry['note'], LIMIT.title, 'agenda note', true), reveal: step(entry['reveal'], 'agenda entry') };
      }) };
    }
    if (layout === 'steps') {
      const steps = list(data['steps'], 1, LIMIT.steps, 'numbered steps').map(item => {
        const entry = fields(item, 'numbered step');
        return { text: text(entry['text'], LIMIT.text, 'step text'), reveal: step(entry['reveal'], 'numbered step') };
      });
      const side = data['aside'] === undefined ? undefined : fields(data['aside'], 'aside');
      return { ...frame, layout, heading: text(data['heading'], LIMIT.title, 'steps heading', true), steps,
        ...(side ? { aside: { title: text(side['title'], LIMIT.title, 'aside title'), bullets: bullets(side['bullets'], 1, 'aside bullets'), reveal: step(side['reveal'], 'aside') } } : {}) };
    }
    if (layout === 'statement') {
      const statement = text(data['text'], LIMIT.title, 'statement text');
      const marks = data['marks'] === undefined ? [] : list(data['marks'], 0, LIMIT.marks, 'statement marks').map(item => {
        const entry = fields(item, 'statement mark');
        const phrase = text(entry['phrase'], LIMIT.title, 'statement mark phrase');
        if (!statement.includes(phrase)) throw new Error(`Invalid deck statement mark "${phrase}": it must be an exact phrase from the statement text.`);
        return { phrase, reveal: step(entry['reveal'], 'statement mark') };
      });
      return { ...frame, layout, kicker: text(data['kicker'], LIMIT.short, 'statement kicker', true), text: statement,
        detail: text(data['detail'], LIMIT.text, 'statement detail', true), marks };
    }
    if (layout === 'contrast') {
      const sides = list(data['sides'], LIMIT.minColumns, LIMIT.minColumns, 'contrast sides (exactly two)').map((item): VisualDeckSide => {
        const side = fields(item, 'contrast side');
        return { ...accent(side, 'contrast side'), kicker: text(side['kicker'], LIMIT.short, 'side kicker', true), title: text(side['title'], LIMIT.title, 'side title'),
          points: list(side['points'], 0, LIMIT.points, 'side points').map(point => text(point, LIMIT.title, 'side point')), reveal: step(side['reveal'], 'contrast side') };
      });
      return { ...frame, layout, sides: [sides[0]!, sides[1]!] };
    }
    if (layout === 'matrix') {
      const axis = (raw: unknown, label: string): VisualDeckAxis => {
        const entry = fields(raw, label);
        return { label: text(entry['label'], LIMIT.short, `${label} label`), low: text(entry['low'], LIMIT.short, `${label} low end`, true), high: text(entry['high'], LIMIT.short, `${label} high end`, true) };
      };
      const quadrants = list(data['quadrants'], LIMIT.quadrants, LIMIT.quadrants, 'matrix quadrants (exactly four: top-left, top-right, bottom-left, bottom-right)').map(item => {
        const quadrant = fields(item, 'matrix quadrant');
        if (quadrant['focus'] !== undefined && typeof quadrant['focus'] !== 'boolean') throw new Error('Invalid deck matrix quadrant focus: use true or false.');
        return { ...accent(quadrant, 'matrix quadrant'), title: text(quadrant['title'], LIMIT.title, 'quadrant title'), detail: text(quadrant['detail'], LIMIT.title, 'quadrant detail', true),
          reveal: step(quadrant['reveal'], 'matrix quadrant'), ...(quadrant['focus'] === true ? { focus: true } : {}) };
      });
      if (quadrants.filter(quadrant => quadrant.focus).length > 1) throw new Error('Invalid deck matrix: at most one quadrant is the focus.');
      return { ...frame, layout, xAxis: axis(data['xAxis'], 'x axis'), yAxis: axis(data['yAxis'], 'y axis'), quadrants };
    }
    if (layout === 'photos') {
      const images = list(data['images'], LIMIT.photos, LIMIT.photos, 'photos (exactly four)').map(item => {
        const entry = fields(item, 'photo');
        return { image: image(entry['image'], 'photo'), reveal: step(entry['reveal'], 'photo') };
      });
      if (new Set(images.map(item => item.image)).size !== images.length) throw new Error('Invalid deck photos: use four different pictures.');
      return { ...frame, layout, images };
    }
    if (layout === 'split') return { ...frame, layout, image: image(data['image'], 'split image'), detail: text(data['detail'], LIMIT.text, 'split detail', true) };
    if (layout === 'figures') {
      return { ...frame, layout, figures: list(data['figures'], 1, LIMIT.figures, 'figures').map(item => {
        const figure = fields(item, 'figure');
        return { value: text(figure['value'], LIMIT.short, 'figure value'), label: text(figure['label'], LIMIT.title, 'figure label'), reveal: step(figure['reveal'], 'figure') };
      }) };
    }
    if (layout === 'icons') {
      return { ...frame, layout, items: list(data['items'], LIMIT.minIcons, LIMIT.icons, 'icon items').map(item => {
        const entry = fields(item, 'icon item');
        const symbol = accent(entry, 'icon item');
        if (!symbol.icon) throw new Error(`Invalid deck icon item: every item needs an icon. Use ${DECK_ICONS.join(', ')}.`);
        return { ...symbol, title: text(entry['title'], LIMIT.title, 'icon item title'), detail: text(entry['detail'], LIMIT.title, 'icon item detail', true), reveal: step(entry['reveal'], 'icon item') };
      }) };
    }
    if (layout === 'stack') {
      return { ...frame, layout, layers: list(data['layers'], LIMIT.minLayers, LIMIT.layers, 'stack layers').map(item => {
        const layer = fields(item, 'stack layer');
        return { ...accent(layer, 'stack layer'), kicker: text(layer['kicker'], LIMIT.short, 'layer kicker', true), title: text(layer['title'], LIMIT.title, 'layer title'),
          detail: text(layer['detail'], LIMIT.title, 'layer detail', true), reveal: step(layer['reveal'], 'stack layer') };
      }) };
    }
    return { ...frame, layout, panels: list(data['panels'], LIMIT.minColumns, LIMIT.panels, 'panels').map(item => {
      const panel = fields(item, 'panel');
      return { ...accent(panel, 'panel'), title: text(panel['title'], LIMIT.title, 'panel title'), meta: text(panel['meta'], LIMIT.title, 'panel meta', true),
        bullets: bullets(panel['bullets'], 0, 'panel bullets'), reveal: step(panel['reveal'], 'panel') };
    }) };
  })();
  const words = visualDeckText(body).join(' ').trim().split(/\s+/).length;
  if (words > VISUAL_DECK_MAX_WORDS) throw new Error(`This deck layout carries ${words} words; one slide holds at most ${VISUAL_DECK_MAX_WORDS}. Shorten it to labels the narration expands on, or split it into two scenes.`);
  return body;
}

/** Every visible string of a deck layout in reading order: the word budget, accessible descriptions and summaries all use it. */
export function visualDeckText(deck: VisualDeck, revealed = Number.POSITIVE_INFINITY): string[] {
  const shown = <T extends { reveal: number }>(items: T[]): T[] => items.filter(item => item.reveal <= revealed);
  const note = (value: VisualDeckNote | undefined): string[] => value && value.reveal <= revealed ? [value.lead, value.text] : [];
  const card = (value: VisualDeckCard): string[] => [value.kicker, value.title, value.meta, value.detail];
  const lanes = (value: VisualDeckLane[], columns: Array<{ reveal: number }>): string[] => value.flatMap(lane => [lane.label,
    ...lane.cells.flatMap((cell, index) => (columns[index]?.reveal ?? 0) <= revealed ? cell : [])]);
  const body = ((): string[] => {
    switch (deck.layout) {
      case 'table': return [...deck.columns, ...shown(deck.rows).flatMap(row => row.cells)];
      case 'cards': return deck.groups.flatMap(group => [group.label, ...shown(group.cards).flatMap(card)]);
      case 'kpis': return shown(deck.cards).flatMap(kpi => [kpi.value, kpi.label, kpi.detail]);
      case 'tiers': return shown(deck.cards).flatMap(card);
      case 'roadmap': return [...shown(deck.phases).flatMap(phase => [phase.title, phase.period]), ...lanes(deck.lanes, deck.phases)];
      case 'lanes': return [...shown(deck.steps).flatMap(entry => [entry.kicker, entry.title]), ...lanes(deck.lanes, deck.steps)];
      case 'agenda': return shown(deck.entries).flatMap(entry => [entry.time, entry.title, entry.note]);
      case 'steps': return [deck.heading, ...shown(deck.steps).map(entry => entry.text),
        ...(deck.aside && deck.aside.reveal <= revealed ? [deck.aside.title, ...deck.aside.bullets] : [])];
      case 'columns': return shown(deck.panels).flatMap(panel => [panel.title, panel.meta, ...panel.bullets]);
      case 'statement': return [deck.kicker, deck.text, deck.detail];
      case 'contrast': return shown(deck.sides).flatMap(side => [side.kicker, side.title, ...side.points]);
      case 'stack': return shown(deck.layers).flatMap(layer => [layer.kicker, layer.title, layer.detail]);
      case 'stages': return shown(deck.stages).flatMap(stage => [stage.title, stage.heading, ...stage.bullets, stage.footer?.label ?? '', stage.footer?.text ?? '']);
      case 'photos': return [];
      case 'split': return [deck.detail];
      case 'figures': return shown(deck.figures).flatMap(figure => [figure.value, figure.label]);
      case 'icons': return shown(deck.items).flatMap(item => [item.title, item.detail]);
      case 'matrix': return [deck.yAxis.label, deck.yAxis.high, deck.yAxis.low, deck.xAxis.label, deck.xAxis.low, deck.xAxis.high,
        ...shown(deck.quadrants).flatMap(quadrant => [quadrant.title, quadrant.detail])];
    }
  })();
  return [deck.intro ?? '', ...note(deck.callout), ...body, ...note(deck.footnote)].filter(item => item.trim());
}
