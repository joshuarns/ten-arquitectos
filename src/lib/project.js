// Turns a WordPress post into the structure of a project page
// (modelled on jsa.com.mx/proyectos/conjunto-juan-de-la-barrera):
//
//   meta line   → first paragraph if it is all <em>/<strong>, e.g.
//                 "Morelia, Michoacán, Mexico — Program: Private Residence — 4,000 m²"
//   intro       → next 1–2 paragraphs, beside the info accordion
//   body        → paragraphs and image blocks in content order. Image blocks
//                 keep the grid the editors built in Gutenberg (see layoutBlock).
//
// ACF fields (if created and exposed in REST) override the parsed meta:
// ubicacion, tipologia, fecha, area, fotografias, creditos.

const EMPHASIS = new Set(['EM', 'STRONG', 'B', 'I', 'BR'])

function isMetaParagraph(el) {
  if (el.tagName !== 'P' || !el.textContent.trim()) return false
  const nodes = [...el.childNodes].filter((n) => n.nodeType !== 3 || n.textContent.trim())
  return nodes.length > 0 && nodes.every((n) => n.nodeType === 1 && EMPHASIS.has(n.tagName))
}

function parseMetaLine(el) {
  const html = el.innerHTML.replace(/<br\s*\/?>/gi, '\n')
  const text = new DOMParser().parseFromString(html, 'text/html').body.textContent
  const segments = text
    .split(/\n|\s+—\s+/)
    .map((s) => s.trim())
    .filter(Boolean)

  const meta = {}
  for (const seg of segments) {
    const labelled = seg.match(/^([^:]{2,30}):\s*(.+)$/)
    if (labelled && /program|programa|tipolog/i.test(labelled[1])) meta.tipologia = labelled[2]
    else if (labelled && /fecha|date|year|año/i.test(labelled[1])) meta.fecha = labelled[2]
    else if (labelled && /foto|photo/i.test(labelled[1])) meta.fotografias = labelled[2]
    else if (/\d\s*(m²|m2|sq\.? ?ft|ft²)/i.test(seg)) meta.area = seg
    else if (seg.includes('/') || /arquitect|architect/i.test(seg)) meta.creditos = seg
    else if (!meta.ubicacion) meta.ubicacion = seg
  }
  return meta
}

// Gutenberg blocks whose grid comes from the editor: a Gallery (columns, crop,
// order, captions), Columns holding images (custom widths, stacked images) or
// a single Image. They are rendered as written, styled by .wp-layout (index.css).
const LAYOUT_BLOCKS = ['wp-block-gallery', 'wp-block-columns', 'wp-block-image']

function layoutBlock(el) {
  const isLayout = LAYOUT_BLOCKS.some((c) => el.classList.contains(c)) || (el.tagName === 'FIGURE' && el.querySelector('img'))
  if (!isLayout || !el.querySelector('img')) return null

  // Plain src only: the anti-bot retry (retryImages.js) works on src, not srcset.
  for (const img of el.querySelectorAll('img')) {
    img.removeAttribute('srcset')
    img.removeAttribute('sizes')
    img.setAttribute('loading', 'lazy')
  }

  // Gallery columns: the editor's "columns-N", or Gutenberg's default of up to
  // three. Phones show at most two.
  for (const gallery of [el, ...el.querySelectorAll('.wp-block-gallery')].filter((g) => g.classList.contains('wp-block-gallery'))) {
    const count = gallery.querySelectorAll('img').length
    const set = [...gallery.classList].map((c) => c.match(/^columns-(\d)$/)?.[1]).find(Boolean)
    const columns = Number(set) || Math.min(count, 3)
    gallery.style.setProperty('--cols', columns)
    gallery.style.setProperty('--cols-sm', Math.min(columns, 2))
  }
  return el.outerHTML
}

function tokenize(html) {
  const body = new DOMParser().parseFromString(html, 'text/html').body
  const tokens = []
  for (const el of body.children) {
    const layout = layoutBlock(el)
    if (layout) tokens.push({ type: 'layout', html: layout })
    else if (el.textContent.trim()) tokens.push({ type: 'text', el })
  }
  return tokens
}

function acfValue(acf, ...keys) {
  if (!acf || Array.isArray(acf)) return undefined
  for (const key of keys) if (acf[key]) return String(acf[key])
  return undefined
}

export function parseProject(html, acf, date) {
  let tokens = tokenize(html)

  let meta = {}
  if (tokens[0]?.type === 'text' && isMetaParagraph(tokens[0].el)) {
    meta = parseMetaLine(tokens[0].el)
    tokens = tokens.slice(1)
  }
  meta = {
    ubicacion: acfValue(acf, 'ubicacion', 'location') ?? meta.ubicacion,
    tipologia: acfValue(acf, 'tipologia') ?? meta.tipologia,
    fecha: acfValue(acf, 'fecha', 'anio', 'year') ?? meta.fecha,
    area: acfValue(acf, 'area', 'area_del_proyecto') ?? meta.area,
    fotografias: acfValue(acf, 'fotografias', 'fotografo') ?? meta.fotografias,
    creditos: acfValue(acf, 'creditos') ?? meta.creditos,
  }

  const intro = []
  while (intro.length < 2 && tokens[0]?.type === 'text') intro.push(tokens.shift().el.outerHTML)

  // Consecutive paragraphs form one text section; each image block its own.
  const sections = []
  for (const token of tokens) {
    if (token.type === 'layout') sections.push({ type: 'layout', html: token.html })
    else if (sections.at(-1)?.type === 'text') sections.at(-1).blocks.push(token.el.outerHTML)
    else sections.push({ type: 'text', blocks: [token.el.outerHTML] })
  }

  const yearMatch = (meta.fecha || '').match(/(19|20)\d{2}(?!.*(19|20)\d{2})/)
  const year = yearMatch ? Number(yearMatch[0]) : new Date(date).getFullYear()

  const info = [
    { label: 'Tipología', value: meta.tipologia },
    { label: 'Fecha', value: meta.fecha },
    { label: 'Área del proyecto', value: meta.area },
    { label: 'Fotografías', value: meta.fotografias },
  ]
  if (meta.creditos) info.push({ label: 'Créditos', value: meta.creditos })

  return { location: meta.ubicacion || '', tipologia: meta.tipologia || '', info, year, intro, sections }
}
