/**
 * Registry of the 7 built-in beat-driven HTML/SVG + GSAP semantic templates.
 */

import { mountAnatomyZoom } from './anatomy-zoom.mjs'
import { mountArtifactDiff } from './artifact-diff.mjs'
import { mountCompareMatrix } from './compare-matrix.mjs'
import { mountDataChart } from './data-chart.mjs'
import { mountMechanismFlow } from './mechanism-flow.mjs'
import { mountSaveCard } from './save-card.mjs'
import { mountTimelineStory } from './timeline-story.mjs'

export const DOM_TEMPLATES = new Map([
  ['mechanism-flow', mountMechanismFlow],
  ['compare-matrix', mountCompareMatrix],
  ['data-chart', mountDataChart],
  ['anatomy-zoom', mountAnatomyZoom],
  ['timeline-story', mountTimelineStory],
  ['artifact-diff', mountArtifactDiff],
  ['save-card', mountSaveCard],
])

const SAVE_CARD_DOM_FIELDS = ['subtitle', 'badge', 'footer', 'theme', 'accent', 'events']

export function isDomPageSpec(spec) {
  if (!spec || typeof spec !== 'object') return false
  if (spec.type === 'custom-gsap') return true
  if (spec.type === 'save-card') {
    if (spec.channel === 'canvas') return false
    return spec.channel === 'dom' || SAVE_CARD_DOM_FIELDS.some(k => spec[k] !== undefined)
  }
  return DOM_TEMPLATES.has(spec.type)
}
