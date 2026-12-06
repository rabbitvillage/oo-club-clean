// 版面的共用規則：程式在 site/js/page-kit.js（後台與瀏覽器共用同一份，業主版-FR-013）。
// 那一份是一般的 <script>（創作者頁一載入就要用），載入之後把東西放在 globalThis.PageKit；這裡載入它、再轉交出去。
// 這裡只是轉接，不要在這裡加任何東西
import '../site/js/page-kit.js';

export const { LIMITS, COLS, BLOCKS, SPACES, IMAGES, goodUrl, newId, defaultPage, blocksOf, hasBlock, blockById, imageIds, videoIds, colsCss, richHtml, cleanPage, normalise, diffCount,
  locate, newBlock, cannotAdd, addBlock, removeBlock, dupBlock, moveBlock, moveUp, moveDown, canShift, setCols,
  CONTRAST, SITE_THEME, PRESETS, BG_ROLES, hex, contrast, mix, themeShape, themeProblem, cleanTheme, presetOf, blockBg, tone, toneCss, stripColors, stripLinks } = globalThis.PageKit;
