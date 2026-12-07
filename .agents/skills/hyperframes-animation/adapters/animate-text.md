# Text Effects — Vocabulary Reference

Use this vocabulary when naming text-animation intents in Animation Plans and implementing them inline with local GSAP timelines (`techniques.md` entry #4 "Per-Word Kinetic Typography" and the text rules in `rules/`).

## Inline GSAP Implementation

Implement text effects directly inside the composition's single paused GSAP timeline using the local `runtime/gsap.min.js` dependency — no external skill installation or network fetch is needed:

- Split words/characters deterministically at init (after `document.fonts.ready`) and register the finished timeline on `window.__timelines`.
- Keep all motion seek-safe via `gsap.fromTo` / `stagger` transforms and `opacity`, never layout reflow properties.
- Match the effect vocabulary below so repeated beats share one consistent design language.

## Effect Vocabulary (24 Named Intents)

- **Per-character (7):** `soft-blur-in`, `per-character-rise`, `typewriter`, `bottom-up-letters`, `top-down-letters`, `stagger-from-center`, `stagger-from-edges`
- **Per-word (8):** `per-word-crossfade`, `spring-scale-in`, `shared-axis-y`, `blur-out-up`, `kinetic-center-build`, `short-slide-right`, `short-slide-down`, `depth-parallax-words`
- **Per-line (2):** `mask-reveal-up`, `line-by-line-slide`
- **Whole element (7):** `micro-scale-fade`, `shimmer-sweep`, `fade-through`, `shared-axis-z`, `scale-down-fade`, `focus-blur-resolve`, `shared-axis-x`

## Plan Notation

```markdown
**Text Animations:**

- Main headline: `kinetic-center-build`
- Eyebrow label: `soft-blur-in`
- Body copy 3 lines: `mask-reveal-up`
```

Implement each named intent deterministically in GSAP (for example, `typewriter` = per-character stepped reveal with `steps(1, end)` and no intermediate blur).
