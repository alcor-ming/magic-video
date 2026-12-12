import { readFileSync, writeFileSync } from 'node:fs'
import { crc32, deflateSync } from 'node:zlib'
import { withBrowser } from '../../../../web/host/cdp.mjs'
import manifest from './manifest.json' with { type: 'json' }

function draw({ width, height }) {
  const scale = 4
  const sheet = new OffscreenCanvas(width * scale, height * scale)
  const brush = sheet.getContext('2d', { willReadFrequently: true })
  brush.scale(scale, scale)
  brush.lineJoin = brush.lineCap = 'round'
  const ink = '#28223b', hair = '#222337', blue = '#384262', shine = '#657498'
  const ruby = '#ae2739', scarlet = '#ee4739', rose = '#ff7960', gold = '#ffbd54', light = '#ffe89a'
  const jade = '#168580', green = '#115464', mint = '#86d8b6', cream = '#fff1cd', dusk = '#eaa771'
  const peach = '#ffdeb2', blush = '#ffac87'
  function shape(path, fill, stroke = null, weight = 5) {
    const form = typeof path === 'string' ? new Path2D(path) : path
    if (fill) {
      brush.fillStyle = fill
      brush.fill(form, 'evenodd')
    }
    if (stroke) {
      brush.strokeStyle = stroke
      brush.lineWidth = weight
      brush.stroke(form)
    }
  }
  function oval(left, top, wide, tall, fill, stroke, weight, angle = 0) {
    const form = new Path2D()
    form.ellipse(left, top, wide, tall, angle, 0, 2 * Math.PI)
    shape(form, fill, stroke, weight)
  }
  function flower(left, top, size, fill, centre) {
    brush.save()
    brush.translate(left, top)
    brush.scale(size, size)
    for (let index = 0; index < 5; index++) {
      oval(0, -11, 8, 11, fill)
      brush.rotate(2 * Math.PI / 5)
    }
    oval(0, 0, 6, 6, centre)
    brush.restore()
  }
  function line(path, stroke, weight) { shape(path, null, stroke, weight) }
  function spark(left, top, size, fill) {
    brush.save()
    brush.translate(left, top)
    brush.scale(size, size)
    shape('M0 -15 Q2 -2 11 0 Q2 2 0 15 Q-2 2 -11 0 Q-2 -2 0 -15', fill)
    brush.restore()
  }

  shape('M337 289 C72 380 351 652 63 676 Q188 714 236 623 C212 691 146 719 107 725 C247 765 325 632 330 521 L482 383Z', blue, ink, 9)
  shape('M304 343 C176 428 342 654 131 697 Q307 692 322 501Z', hair)
  line('M272 382 C136 473 325 581 93 655 M280 366 C99 419 226 635 49 651', ink, 2)
  line('M244 394 C113 475 244 600 110 616', blue, 1)
  shape('M354 219 C210 177 245 323 72 237 Q95 278 68 304 C219 352 265 207 337 257Z', scarlet, ruby)
  line('M325 219 C239 196 211 341 77 289', gold, 5)
  line('M351 239 C220 195 196 388 42 306', ruby, 3)
  line('M314 230 C168 241 203 375 52 355', scarlet, 1.5)
  shape('M455 836 C177 907 212 1135 47 1006 Q58 1043 41 1064 C240 1173 224 967 427 942Z', ruby, ink, 6)
  line('M70 1041 Q175 1123 251 986', rose, 8)
  for (const side of [-1, 1]) {
    brush.save()
    brush.translate(496, 0)
    brush.scale(side, 1)
    shape('M36 1231 L130 1231 L146 1437 L65 1446Z', cream, ink, 8)
    shape('M36 1240 L130 1240 L136 1356 L52 1334Z', dusk)
    shape('M51 1392 Q94 1416 147 1387 L150 1418 Q196 1422 198 1455 Q199 1476 179 1476 H57 Q38 1473 49 1440Z', ink, ink, 8)
    shape('M61 1421 L100 1425 Q159 1391 187 1446 L58 1448Z', ruby)
    line('M53 1460 H188', gold, 5)
    flower(138, 1429, .64, light, ruby)
    brush.restore()
  }
  shape('M350 838 Q310 994 179 1191 Q293 1354 773 1271 Q729 1113 590 837Z', green, ink, 10)
  shape('M371 887 Q318 1071 210 1189 Q327 1329 727 1254 Q703 1150 582 882Z', jade)
  shape('M415 912 Q399 1139 320 1256 L422 1280 L446 916 M519 921 L564 1271 L649 1263 Q565 1034 574 922', green)
  shape('M464 906 L435 1284 L549 1284 L502 908', mint)
  line('M199 1188 Q305 1333 755 1258 M223 1154 Q337 1286 734 1227', gold, 7)
  for (let index = 0; index < 10; index++) {
    const left = 267 + index * 49
    flower(left, 1237 - .00091 * (left - 526) ** 2 - (index % 2) * 25, .65, light, scarlet)
  }
  shape('M357 628 Q239 672 130 818 Q105 851 148 899 L270 949 Q319 944 392 827 L343 699Z M311 719 L323 798 L222 848 Q243 784 311 719Z', jade, ink, 9)
  shape('M151 806 Q204 727 309 669 L242 752 L195 831Z', mint)
  shape('M240 852 Q267 826 334 786 L392 838 Q329 957 279 956 Q227 953 203 896Z', green, ink, 7)
  line('M222 883 Q240 926 286 937 Q321 922 371 837', gold, 6)
  flower(281, 885, 1.18, mint, gold)
  shape('M558 627 Q630 615 716 675 L779 552 L839 596 Q833 785 761 896 Q706 953 568 826Z', jade, ink, 10)
  shape('M632 694 Q705 775 750 717 Q724 759 646 742 L746 872 L597 825Z', green)
  line('M776 628 Q764 730 723 746 M737 900 Q793 841 805 743', mint, 8)
  flower(749, 794, 1.23, light, scarlet)
  shape('M356 594 Q455 552 564 595 L657 671 L602 855 Q469 907 323 857 L306 677Z', cream, ink, 9)
  shape('M388 554 L529 548 L536 663 L475 714 L410 668Z', blush, ink)
  shape('M346 635 L388 602 L545 756 L504 798Z', jade, green)
  shape('M565 598 Q482 730 342 791 L356 850 Q517 796 612 637Z', jade, green)
  line('M587 620 Q510 739 362 811', gold, 7)
  shape('M331 816 Q448 837 613 797 L622 894 Q493 936 334 907Z', ruby, ink, 8)
  line('M345 841 Q463 864 611 823 M344 888 Q479 911 616 870', gold, 7)
  shape('M474 878 Q346 924 297 1077 L369 1054 L395 1096 L489 900 L597 1117 L612 1050 L663 1069 Q614 938 507 856Z', scarlet, ruby, 7)
  line('M332 1046 L480 884 L624 1053', gold, 6)
  oval(487, 861, 47, 47, green, gold, 9)
  flower(487, 861, 1.65, gold, ruby)
  shape('M328 792 Q363 768 394 784 Q412 802 387 805 Q412 840 364 844 L315 824Z', peach, ink, 6)
  line('M386 805 L363 806 M389 820 L361 823', dusk, 4)
  shape('M321 594 Q401 657 567 579 L659 660 Q633 702 587 710 Q478 706 406 746 Q326 707 268 676Z', scarlet, ink, 8)
  line('M285 669 L406 727 Q489 687 586 693 Q625 683 644 661', gold, 7)
  flower(419, 690, 1.34, light, ruby)
  shape('M746 594 L774 549 L840 577 L836 646 Q787 649 746 594Z', cream, ink, 7)
  line('M776 558 Q869 529 974 523', ink, 14)
  line('M776 555 Q869 526 974 520', gold, 6)
  shape('M768 563 Q747 526 776 516 Q790 491 828 519 Q843 534 821 569 L805 593Z', peach, ink, 7)
  line('M778 516 L779 541 M794 511 L795 537 M810 516 L811 534', dusk, 4)
  line('M871 653 L912 526 L958 653', ruby, 8)
  line('M871 653 L912 526 L958 653', gold, 3)
  for (const offset of [-14, -6, 0, 9, 13]) {
    line(`M${909 + offset} 853 q10 89 ${-52 + offset} 133`, ruby, 3)
  }
  shape('M906 890 Q909 946 846 991 L881 993 Q940 939 921 890Z', scarlet, ruby)
  oval(914, 883, 13, 14, gold, ink, 4)
  oval(913, 750, 96, 98, scarlet, ink, 8)
  oval(913, 750, 70, 96, rose, ruby, 4)
  oval(913, 750, 36, 94, gold, ruby, 4)
  for (const top of [642, 831]) {
    shape(`M859 ${top} h108 l-8 30 h-92Z`, green, ink, 7)
    line(`M870 ${top + 15} h86`, gold, 6)
  }
  flower(913, 749, 1.8, cream, ruby)
  spark(852, 736, 1, light)
  spark(973, 764, 1, light)

  oval(392, 162, 128, 122, hair, ink, 9)
  shape('M288 141 Q365 -1 490 120 Q383 72 288 171Z', blue)
  line('M310 122 Q384 42 471 106', shine, 4)
  line('M322 90 Q381 3 488 74', hair, 2)
  line('M290 157 Q225 68 331 55 M436 66 Q554 43 525 166', hair, 1.5)
  shape('M283 281 Q343 133 465 151 L501 184 Q356 170 308 308Z', scarlet, ruby, 8)
  line('M300 274 Q339 162 481 165', gold, 5)
  shape('M276 512 C164 170 562 29 684 307 Q732 391 672 511 Q693 551 713 550 Q676 597 626 541 L324 540 Q283 607 233 547 Q270 553 276 512Z', hair, ink, 9)
  line('M528 175 C686 94 803 325 693 409 M644 232 Q764 289 721 473 Q711 526 763 528', hair, 2)
  line('M574 194 C754 193 753 412 776 424 M677 321 Q775 490 701 519', hair, 1)
  oval(301, 464, 48, 50, peach, ink, 7)
  oval(654, 464, 41, 47, peach, ink, 7)
  shape('M308 370 Q405 187 641 315 Q692 541 550 593 Q506 614 469 600 Q307 570 308 370Z', peach, ink, 8)
  shape('M309 386 Q325 526 461 586 Q516 606 597 559 Q552 608 488 601 Q331 578 309 386', blush)
  for (const [left, top] of [[425, 441], [590, 426]]) {
    oval(left - 16, top + 57, 41, 14, blush)
    oval(left, top, 42, 48, cream)
    oval(left + 8, top - 1, 31, 41, '#743542', ink, 6)
    oval(left + 11, top - 10, 23, 29, ink)
    oval(left + 16, top + 24, 12, 5, gold)
    oval(left - 5, top - 17, 11, 12, '#fffdf3')
    oval(left + 23, top + 5, 5, 5, cream)
    brush.save()
    brush.translate(left, top)
    line('M-45 -11 Q-8 -83 44 -23 L54 -27', ink, 10)
    line('M-34 -75 Q-10 -95 21 -80', blue, 7)
    line('M-26 53 l-6 9 M-11 54 l-6 9 M4 52 l-6 9', rose, 3)
    brush.restore()
  }
  line('M522 479 q-9 7 2 10', dusk, 4)
  shape('M489 523 Q518 529 551 512 Q529 576 489 523Z', ruby, ink, 4)
  line('M511 536 Q522 531 533 533', rose, 6)
  shape('M269 381 Q253 182 468 179 Q650 175 680 358 Q584 348 535 258 Q526 317 460 352 Q488 316 482 292 Q419 378 335 372 Q317 484 358 517 Q277 494 269 381Z', hair)
  shape('M287 366 Q311 208 459 208 Q418 299 307 353 L379 281Z M494 202 Q615 195 662 320 Q587 299 544 231 L565 276Z', blue)
  line('M320 309 Q360 248 413 236 M572 236 L618 273 M413 318 Q468 267 465 231', shine, 7)
  line('M532 252 Q574 337 667 356 M327 377 Q402 388 478 306', ink, 6)
  line('M292 390 Q264 531 350 560 M630 267 Q791 343 660 530', hair, 2)
  line('M238 195 L412 310', ink, 16)
  line('M238 195 L412 310', gold, 9)
  oval(223, 186, 22, 22, jade, light, 7)
  line('M283 274 Q236 324 238 454 M263 273 Q196 334 214 448', gold, 3)
  for (const [left, top] of [[238, 453], [214, 424]]) {
    oval(left, top, 11, 11, gold, ruby, 3)
    shape(`M${left} ${top + 13} q-28 24 -15 78 l24 -12Z`, scarlet, ruby, 3)
  }
  flower(294, 265, 2.65, ruby, gold)
  flower(294, 265, 2.15, scarlet, light)
  flower(339, 232, 1.05, gold, ruby)
  spark(294, 265, 1.44, cream)
  for (const [left, top] of [[286, 501], [668, 501]]) {
    oval(left, top, 11, 11, gold, ruby, 3)
    oval(left, top + 26, 12, 16, jade, light, 4)
  }
  const output = new OffscreenCanvas(width, height)
  const context = output.getContext('2d', { willReadFrequently: true })
  context.imageSmoothingQuality = 'high'
  context.drawImage(sheet, 0, 0, width, height)
  const pixels = context.getImageData(0, 0, width, height).data
  let seed = 71
  let encoded = ''
  for (let offset = 0; offset < pixels.length; offset += 4) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    if (pixels[offset + 3]) {
      const grain = (seed >>> 29) - 3
      for (let channel = 0; channel < 3; channel++) pixels[offset + channel] += grain
    }
  }
  for (let offset = 0; offset < pixels.length; offset += 24576) {
    encoded += btoa(String.fromCharCode(...pixels.subarray(offset, offset + 24576)))
  }
  return encoded
}

function chunk(type, data) {
  const bytes = Buffer.alloc(12 + data.length)
  bytes.writeUInt32BE(data.length)
  bytes.write(type, 4)
  data.copy(bytes, 8)
  bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4)
  return bytes
}

const [art] = manifest.assets
const code = `${readFileSync(new URL('../../../../web/host/gpu.mjs', import.meta.url), 'utf8')}
window.mount = () => {
  const gl = document.createElement('canvas').getContext('webgl2')
  window.bridge = { draw: ${draw}, dispose() {} }
  return { gpu: inspectContext(gl) }
}`
const pixels = await withBrowser(open => open(code, art, {}, async ({ evaluate }) =>
  Buffer.from(await evaluate(`bridge.draw(${JSON.stringify(art)})`), 'base64')))
const header = Buffer.alloc(13)
header.writeUInt32BE(art.width)
header.writeUInt32BE(art.height, 4)
header.set([8, 6], 8)
const stride = art.width * 4
const rows = Buffer.alloc(art.height * (stride + 1))
for (let row = 0; row < art.height; row++) pixels.copy(rows, row * (stride + 1) + 1, row * stride, (row + 1) * stride)
writeFileSync(new URL(art.file, import.meta.url), Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'),
  chunk('IHDR', header), chunk('IDAT', deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0))]))
