import { evaluate } from './lantern-cutaway.mjs'
import { register } from './stage.mjs'

export const resources = {
  'window-theatre': register,
  'paper-host': 'actor',
  'red-lantern': 'prop',
  'lantern-cutaway': { evaluate, inputs: { reserved: [] } },
  mei: { name: '阿梅', background: '#994131' },
  lin: { name: '小林', background: '#216661' },
  opening: '一张纸，\n能点亮夜吗？',
  stageLabel: '纸灯小戏  ·  窗前',
  lineOne: '猜猜看，一张纸能点亮夜吗？',
  lineTwo: '提起这盏灯，看看里面藏着什么。',
  lineThree: '烛芯一点亮，薄薄的纸就透出了暖光。',
  lineFour: '瞧，整扇窗都亮了。'
}
