import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkComposition, evaluateFrame, shellRects, subtitleRect } from '../../web/stage3d-core/evaluate/frame.mjs'

function basePlan() {
  return {
    schema: 'ShowPlan/v1',
    id: 'assist-eval',
    width: 1920,
    height: 1080,
    frames: 180,
    fps: { p: 30, q: 1 },
    assets: {
      room: { id: 'room', kind: 'stage' },
      host: { id: 'host', kind: 'actor' },
      device: { id: 'device', kind: 'prop' },
      card: { id: 'card', kind: 'prop' },
      page1: { id: 'page1', kind: 'page', frames: 60 }
    },
    speakers: { mei: 'left', lin: 'right' },
    stage: {
      stageId: 'room',
      type: 'paper-stage',
      nodes: [
        { id: 'a', asset: 'host', at: [-1.2, 0, -1], pivots: { eyes: [0, 1.5, 0] } },
        { id: 'pc', asset: 'device', at: [0, 1, -0.35], pivots: { focus: [0, 0.28, 0] } },
        { id: 'sign', asset: 'card', at: [0.6, 1, -0.2], pivots: { move: [0, 0, 0], popUp: [0, 0, 0], flipY: [0, 0, 0] } }
      ],
      actions: {
        'sign.show': {
          target: 'sign.show',
          events: [
            { span: [10, 30], after: 'reset', enterFrames: 5, exitFrames: 5 },
            { span: [45, 70], after: 'hold', enterFrames: 4 }
          ]
        },
        'sign.highlight': {
          target: 'sign.highlight',
          span: [50, 65], after: 'reset', enterFrames: 3, exitFrames: 3, intensity: 0.8
        },
        'sign.move': {
          target: 'sign.move',
          events: [
            { span: [15, 25], delta: [0.4, 0, 0], after: 'hold', ease: 'quintic' },
            { span: [50, 60], delta: [-0.2, 0.1, 0], after: 'hold' }
          ]
        }
      },
      boards: {
        pc: {
          type: 'hinged-board', baseSize: [0.936, 0.62, 0.035], lidSize: [0.936, 0.56, 0.022],
          hinge: [0, 0.022, -0.288], restYawDeg: 0, openDeg: 97,
          surfaces: {
            screen: {
              center: [0, 0.28, 0.0115], right: [1, 0, 0], up: [0, 1, 0], size: [0.864, 0.486], uvOrigin: 'top-left',
              defaultContent: { kind: 'card', title: 'IDLE' },
              feeds: [
                { id: 'f1', kind: 'image', uri: 'asset://work/img', span: [10, 40], transitionFrames: 4 },
                { id: 'f2', kind: 'card', title: 'CARD', span: [40, 140], transitionFrames: 4 }
              ]
            }
          }
        }
      },
      overlays: [
        {
          id: 'sp1', kind: 'step-progress', span: [10, 100],
          steps: [{ label: 'ONE', frame: 10 }, { label: 'TWO', frame: 35 }, { label: 'THREE', frame: 60 }]
        }
      ],
      paper: {
        version: 1, shots: [], turns: [], voiced: [], lightKeys: [], nonFrontal: [],
        actors: { a: { speakerId: 'mei', phase: [0, 0, 0, 0], fb: 0.25, ft: 0.6, beats: [], blinks: [], poses: [{ height: 1.8, blink: false, expressionBlinks: [] }] } }
      }
    },
    camera: [{ frame: 0, eye: [0, 1.3, 3.6], aim: 'pc.focus', fovY: 32 }],
    lighting: [{ frame: 0, preset: 'day' }],
    edit: [
      { span: [0, 90], primarySurface: { kind: 'Stage', stageId: 'room' } },
      {
        span: [90, 120],
        primarySurface: { kind: 'Page', instanceId: 'B1', cardId: 'page1', inFrame: 90, sourceIn: 0 },
        via: { kind: 'portal', span: [75, 90], carrier: 'pc.screen', path: { mode: 'approach' } }
      },
      { span: [120, 180], primarySurface: { kind: 'Stage', stageId: 'room' } }
    ],
    captions: [],
    titles: []
  }
}

test('evaluateFrame handles prop show/highlight, board screen feeds/portal handoff, and step overlays', () => {
  const plan = basePlan()
  const f = n => evaluateFrame(plan, n)

  // Prop show/hide lifecycle
  assert.equal(f(5).paper.props.sign.visible, false)
  assert.equal(f(5).paper.props.sign.visibility, 0)
  assert.ok(f(10).paper.props.sign.visible && f(10).paper.props.sign.visibility > 0 && f(10).paper.props.sign.visibility < 1)
  assert.equal(f(20).paper.props.sign.visibility, 1)
  assert.equal(f(35).paper.props.sign.visible, false)
  assert.equal(f(60).paper.props.sign.visibility, 1)
  assert.equal(f(130).paper.props.sign.visible, true) // after: hold persists!

  // Prop highlight scalar
  assert.equal(f(49).actions['sign.highlight'], 0)
  assert.equal(f(55).actions['sign.highlight'], 0.8)
  assert.equal(f(65).actions['sign.highlight'], 0)

  // Multi-segment move accumulates cleanly
  assert.ok(Math.abs(f(30).positions.sign[0] - 1.0) < 1e-9)
  assert.ok(Math.abs(f(65).positions.sign[0] - 0.8) < 1e-9)
  assert.ok(Math.abs(f(65).positions.sign[1] - 1.1) < 1e-9)

  // Hinged-board screen feeds -> portal -> resumed feed -> default
  assert.equal(f(5).boards.pc.surfaces.screen.content.mode, 'default')
  assert.equal(f(10).boards.pc.surfaces.screen.content.mode, 'feed')
  assert.equal(f(10).boards.pc.surfaces.screen.content.feedId, 'f1')
  assert.equal(f(10).boards.pc.surfaces.screen.content.prevDefault, true)
  assert.equal(f(40).boards.pc.surfaces.screen.content.feedId, 'f2')
  assert.equal(f(40).boards.pc.surfaces.screen.content.prevFeedId, 'f1')
  // During portal window [75, 90), portal takes over pc.screen cleanly and overlays suppress!
  assert.equal(f(80).boards.pc.surfaces.screen.content.mode, 'portal')
  assert.deepEqual(f(80).overlays, [])
  // After returning to A-side at 120, f2 resumes cleanly until 140 then default returns.
  assert.equal(f(125).boards.pc.surfaces.screen.content.mode, 'feed')
  assert.equal(f(125).boards.pc.surfaces.screen.content.feedId, 'f2')
  assert.equal(f(145).boards.pc.surfaces.screen.content.mode, 'default')

  // Step progress advances deterministically across step keyframes
  assert.equal(f(15).overlays[0].stepIndex, 0)
  assert.equal(f(35).overlays[0].stepIndex, 1)
  assert.equal(f(65).overlays[0].stepIndex, 2)
  assert.deepEqual(f(95).overlays, []) // B-side Page frame suppresses A-side overlays
})

test('checkComposition enforces overlay safe-zone, face/eye, brand, subtitle, shell and pair gates', () => {
  const plan = { fps: { p: 30, q: 1 } }
  const actor = {
    id: 'a', isLead: true, visible: true, calibrated: true,
    bodyRect: [15, 25, 22, 60], headRect: [18, 26, 16, 22],
    faceRect: [20, 31, 12, 16], eyeRect: [21, 34, 10, 5],
    faceHeightPct: 16, order: 1
  }
  const brand = { id: 'brand', rect: [3, 3, 18, 7] }
  const leftShell = { id: 'left', rect: shellRects.left }
  const cleanOverlay = { id: 'kw1', kind: 'keyword-pop', rect: [68, 6, 24, 14], overflow: false }

  const report = checkComposition(plan, 90, {
    actors: [actor], blockers: [brand, leftShell], overlays: [cleanOverlay]
  }, [], false)
  assert.equal(report.overlays.length, 1)
  assert.equal(report.overlays[0].safeZoneCompliant, true)
  assert.ok(report.dom.some(item => item.id === 'overlay:kw1'))

  // Face / Eye collision fails (and eye is NEVER exemptable!)
  const eyeHit = { id: 'badEye', kind: 'keyword-pop', rect: [20, 32, 14, 10] }
  const exemption = [{ target: 'a', occluder: 'overlay:badEye', span: [0, 180], reason: 'attempt' }]
  assert.throws(
    () => checkComposition(plan, 90, { actors: [actor], blockers: [brand], overlays: [eyeHit] }, exemption, false),
    /composition unreadable.*overlay:badEye eye/
  )

  // Subtitle safe-zone collision fails
  const subHit = { id: 'badSub', kind: 'corner-evidence', rect: [65, 76, 20, 12] }
  assert.throws(
    () => checkComposition(plan, 90, { actors: [actor], blockers: [brand], overlays: [subHit] }, [], false),
    /overlay collision.*overlay:badSub \/ subtitle/
  )
  assert.ok(subHit.rect[1] + subHit.rect[3] > subtitleRect[1])

  // Brand collision fails
  const brandHit = { id: 'badBrand', kind: 'step-progress', rect: [15, 4, 24, 8] }
  assert.throws(
    () => checkComposition(plan, 90, { actors: [actor], blockers: [brand], overlays: [brandHit] }, [], false),
    /overlay collision.*overlay:badBrand \/ brand/
  )

  // Shell collision fails
  const shellHit = { id: 'badShell', kind: 'opinion-bubble', rect: [8, 58, 18, 12] }
  assert.throws(
    () => checkComposition(plan, 90, { actors: [actor], blockers: [brand, leftShell], overlays: [shellHit] }, [], false),
    /overlay collision.*overlay:badShell \/ left/
  )

  // Pairwise overlay collision fails
  const ovA = { id: 'ovA', kind: 'keyword-pop', rect: [62, 10, 22, 12] }
  const ovB = { id: 'ovB', kind: 'data-contrast', rect: [74, 15, 20, 12] }
  assert.throws(
    () => checkComposition(plan, 90, { actors: [actor], blockers: [brand], overlays: [ovA, ovB] }, [], false),
    /overlay collision.*overlay:ovA \/ overlay:ovB/
  )

  // Pointer callout targetPoint inside actor eyeRect fails
  const badPtr = { id: 'ptr1', kind: 'pointer-callout', rect: [68, 10, 20, 10], targetPoint: [25, 36] }
  assert.throws(
    () => checkComposition(plan, 90, { actors: [actor], blockers: [brand], overlays: [badPtr] }, [], false),
    /composition unreadable.*overlay:ptr1 eye pointer target occlusion/
  )

  // Pointer callout: card safe + target outside eye/head, but leader segment crosses eye (non-exemptable!)
  const leaderEye = {
    id: 'ptrEye', kind: 'pointer-callout', rect: [42, 12, 18, 8],
    targetPoint: [14, 52], targetRect: [13.2, 50.5, 1.6, 3.0],
    leaderSegments: [[14, 52, 39.7, 16], [39.7, 16, 42, 16]],
    leaderHalfWidth: [0.18, 0.32]
  }
  const eyeEx = [{ target: 'a', occluder: 'overlay:ptrEye', span: [0, 180], reason: 'attempt' }]
  assert.throws(
    () => checkComposition(plan, 90, { actors: [actor], blockers: [brand], overlays: [leaderEye] }, eyeEx, false),
    /composition unreadable.*overlay:ptrEye eye pointer leader occlusion/
  )

  // Pointer callout: stroke half-width grazing actor face/eye is caught
  const strokeGraze = {
    id: 'ptrGraze', kind: 'pointer-callout', rect: [42, 12, 18, 8],
    targetPoint: [34.2, 55], targetRect: [33.4, 53.5, 1.6, 3.0],
    leaderSegments: [[34.2, 55, 34.2, 16], [34.2, 16, 42, 16]],
    leaderHalfWidth: [0.3, 0.3]
  }
  assert.throws(
    () => checkComposition(plan, 90, { actors: [actor], blockers: [brand], overlays: [strokeGraze] }, [], false),
    /composition unreadable.*overlay:ptrGraze head pointer leader occlusion/
  )

  // Pointer callout: card safe + target [51, 88] inside subtitle fails (both targetRect & bare targetPoint)
  const ptrSub = {
    id: 'ptrSub', kind: 'pointer-callout', rect: [42, 12, 18, 8],
    targetPoint: [51, 88], targetRect: [50.2, 86.5, 1.6, 3.0],
    leaderSegments: [[51, 88, 62, 16], [62, 16, 60, 16]],
    leaderHalfWidth: [0.18, 0.32]
  }
  assert.throws(
    () => checkComposition(plan, 90, { actors: [actor], blockers: [brand], overlays: [ptrSub] }, [], false),
    /overlay collision.*overlay:ptrSub \/ subtitle pointer target/
  )
  assert.throws(
    () => checkComposition(plan, 90, { actors: [actor], blockers: [brand], overlays: [{ id: 'ptrSubPt', kind: 'pointer-callout', rect: [42, 12, 18, 8], targetPoint: [51, 88] }] }, [], false),
    /overlay collision.*overlay:ptrSubPt \/ subtitle pointer target/
  )

  // Pointer callout: leader crossing subtitle or another overlay or out of viewport fails
  const ptrSubLeader = {
    id: 'ptrSubLine', kind: 'pointer-callout', rect: [42, 12, 18, 8],
    targetPoint: [51, 97], targetRect: [50.2, 95.5, 1.6, 3.0],
    leaderSegments: [[51, 97, 62, 16], [62, 16, 60, 16]],
    leaderHalfWidth: [0.18, 0.32]
  }
  assert.throws(
    () => checkComposition(plan, 90, { actors: [actor], blockers: [brand], overlays: [ptrSubLeader] }, [], false),
    /overlay collision.*overlay:ptrSubLine \/ subtitle pointer leader/
  )
  const ptrPair = {
    id: 'ptrPair', kind: 'pointer-callout', rect: [42, 12, 18, 8],
    targetPoint: [82, 50], targetRect: [81.2, 48.5, 1.6, 3.0],
    leaderSegments: [[82, 50, 72, 16], [72, 16, 60, 16]],
    leaderHalfWidth: [0.18, 0.32]
  }
  assert.throws(
    () => checkComposition(plan, 90, { actors: [actor], blockers: [brand], overlays: [cleanOverlay, ptrPair] }, [], false),
    /overlay collision.*overlay:ptrPair \/ overlay:kw1 pointer leader/
  )
  const ptrOob = {
    id: 'ptrOob', kind: 'pointer-callout', rect: [42, 12, 18, 8],
    targetPoint: [99.6, 50], targetRect: [98.8, 48.5, 1.6, 3.0],
    leaderSegments: [[99.6, 50, 62, 16], [62, 16, 60, 16]],
    leaderHalfWidth: [0.18, 0.32]
  }
  assert.throws(
    () => checkComposition(plan, 90, { actors: [actor], blockers: [brand], overlays: [ptrOob] }, [], false),
    /overlay unsafe.*overlay:ptrOob.*pointer target out of bounds/
  )

  // Pointer callout: card safe + leader & target ring clear of all protected zones PASSES
  const cleanPtr = {
    id: 'ptrOk', kind: 'pointer-callout', rect: [42, 12, 18, 8],
    targetPoint: [65, 50], targetRect: [64.2, 48.5, 1.6, 3.0],
    leaderSegments: [[65, 50, 62.3, 16], [62.3, 16, 60, 16]],
    leaderHalfWidth: [0.18, 0.32]
  }
  const ptrReport = checkComposition(plan, 90, {
    actors: [actor], blockers: [brand, leftShell], overlays: [cleanOverlay, cleanPtr]
  }, [], false)
  const reportedPtr = ptrReport.overlays.find(o => o.id === 'ptrOk')
  assert.equal(reportedPtr.safeZoneCompliant, true)
  assert.deepEqual(reportedPtr.targetRect, cleanPtr.targetRect)
  assert.deepEqual(reportedPtr.leaderSegments, cleanPtr.leaderSegments)

  // Viewport overflow / text overflow fails
  assert.throws(
    () => checkComposition(plan, 90, { actors: [actor], blockers: [brand], overlays: [{ ...cleanOverlay, overflow: true }] }, [], false),
    /overlay unsafe.*overlay:kw1/
  )
})
