import { defineConfig, presetAttributify, presetIcons, presetUno, presetWebFonts } from 'unocss'
import { icons as carbonIcons } from '@iconify-json/carbon'
import { icons as faSolidIcons } from '@iconify-json/fa-solid'
import { icons as svgSpinnerIcons } from '@iconify-json/svg-spinners'

export default defineConfig({
  content: {
    pipeline: {
      include: [
        /\.(vue|svelte|[jt]sx|mdx?|astro|elm|php|phtml|html)($|\?)/,
        'src/**/*.{js,ts}',
      ],
    },
  },
  presets: [
    presetUno(),
    presetAttributify(),
    presetIcons({
      scale: 1.2,
      warn: false,
      collections: {
        carbon: () => carbonIcons,
        fas: () => faSolidIcons,
        'svg-spinners': () => svgSpinnerIcons,
      },
    }),
    // presetWebFonts 暂时禁用（网络超时）
    // presetWebFonts({
    //   fonts: {
    //     sans: 'DM Sans',
    //     serif: 'DM Serif Display',
    //     mono: 'DM Mono',
    //   },
    // }),
  ],
})
