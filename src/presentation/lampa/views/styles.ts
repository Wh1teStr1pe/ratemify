import { badgeStyle } from './poster_styles';
import { cardifyStyle } from './cardify_styles';
import { displayOrder, displayedSources } from '../sources/displayed_sources';
import { lampaMarkup } from '../markup/lampa_markup';
import { pluginMarkers as m } from './plugin_markers';

// Lampa's other native scores are hidden too, since the plugin's scores replace the row's ratings.
const nativeScores = Object.freeze([...lampaMarkup.detailNativeScores, ...displayOrder.map(source => displayedSources[source].nativeScore)]);

const detail = '.' + m.detailActive;
const score = '.' + m.detailScore;
const scoreGap = '.45em';
// Lampa sets an important 1em margin on every item. Group the scores more tightly,
// keeping the age label's own spacing between groups.
const constrained = lampaMarkup.detailControls + '[data-lpr-labels] ' + detail;
const separate = lampaMarkup.detailControls + '[data-lpr-labels="separate"] ' + detail;
const detailStyle = `
  ${nativeScores.map(native => detail + ' > .' + native).join(',')} { display:none!important }
  ${score} > div:last-child { display:block }
  ${score} > div:first-child { width:auto;min-width:1.8em;white-space:nowrap;min-height:1.12lh }
  ${detail} > ${score} { margin-right:0!important }
  ${detail} > ${score} + ${score} { margin-left:${scoreGap}!important }
  ${detail} > ${score} + :is(${lampaMarkup.detailLabels}) { margin-left:1em!important }
  ${lampaMarkup.detailControls}:has(${detail}) { min-width:0 }
  ${lampaMarkup.detailControls}[data-lpr-labels="measure"] ${detail} { width:max-content;flex:none }
  ${constrained} > ${score} > div:last-child { padding-inline:calc(.5em - .1em * var(--lpr-label-tight,0)) }
  ${constrained} > :last-child { margin-right:0!important }
  ${constrained} > ${score} + ${score} { margin-left:calc(${scoreGap} - .22em * var(--lpr-label-tight,0))!important }
  ${constrained} > ${score} + :is(${lampaMarkup.detailLabels}) { margin-left:calc(1em - .53em * var(--lpr-label-tight,0))!important }
  ${constrained} > :not(${score}):has(+ ${lampaMarkup.status}) { margin-right:calc(1em - .53em * var(--lpr-label-tight,0))!important }

  /* Keep the native labels together below the scores when even the smallest gaps cannot fit. */
  ${separate} { flex-wrap:wrap;row-gap:0!important;max-width:100% }
  ${separate}::after { content:"";order:1;flex:0 0 100%;height:0 }
  ${separate} > :is(${lampaMarkup.detailLabels}) { order:2;margin-top:.5em }
  ${separate} > ${score} + :is(${lampaMarkup.detailLabels}) { margin-left:0!important }
  ${separate} > ${lampaMarkup.status} { white-space:normal;overflow-wrap:anywhere;max-width:calc(100% - 5em) }
`;

// Match the native feed label's line height, vertical padding and corner radius.
const ratedHeader = lampaMarkup.feedHeader + ':has(> .' + m.feedRow + ')';
const feedArtwork = ':has(> ' + lampaMarkup.feedArtwork + ') > ' + ratedHeader;
const feedStyle = `
  .${m.feedMetadata} + ${lampaMarkup.feedInfo} { display:none!important }
  .${m.feedMetadata} { font-size:1.3em;opacity:.5;margin-top:.7em }
  @media (max-width:580px) {
    .${m.feedMetadata} { font-size:1.1em }
  }
  ${lampaMarkup.feedMini} .${m.feedMetadata} { font-size:1.1em }
  ${ratedHeader} { container:lpr-feed / inline-size;flex-wrap:wrap;row-gap:.5em;box-sizing:border-box }
  /* Leave the native timeline clear when a whole category moves to a new line. */
  ${ratedHeader}:has(> ${lampaMarkup.feedIcon}) { padding-left:3.8em }
  ${ratedHeader} > ${lampaMarkup.feedIcon} { margin-left:-3.8em }
  /* The absolute image is 8% from the right. Episodes and trailers use a 35% preview. */
  @media (min-width:401px) {
    ${lampaMarkup.feedItem}${feedArtwork} { max-width:64% }
  }
  @media (min-width:768px) {
    ${lampaMarkup.feedItem}:is(${lampaMarkup.feedWithPreview})${feedArtwork} { max-width:calc(57% - 1.35em) }
  }
  .${m.feedRow} { --lpr-feed-gap:.65em;display:flex;flex-wrap:wrap;align-items:center;gap:var(--lpr-feed-gap);margin-right:var(--lpr-feed-gap) }
  .${m.feedRow} > .${m.feedScore} { margin:0;font-size:1.1em;line-height:1;white-space:nowrap;flex-shrink:0 }
  .${m.feedRow} > .${m.feedScore} > div:first-child {
    width:auto;height:auto;min-width:1.8em;padding:.3em .32em;border-radius:inherit
  }
  .${m.feedRow} > .${m.feedScore} > div:last-child { display:block;font-size:inherit }
  @container lpr-feed (max-width:56em) {
    .${m.feedRow} > .${m.feedScore} > div:first-child { min-width:1.55em;padding-inline:.15em }
    .${m.feedRow} > .${m.feedScore} > div:last-child { padding-inline:.25em }
  }
`;

// The gap is relative to Lampa's 1.45em score, even when the sidebar caps the font.
const torrentScore = '.' + m.torrentRow + ' > ' + score;
const torrentStyle = `
  .${m.torrentActive} { flex-wrap:wrap;margin-bottom:1.35em }
  .${m.torrentActive} ${lampaMarkup.torrentVote} { display:none!important }
  .${m.torrentRow} {
    display:flex;align-items:center;width:calc(100% - 2px);margin-top:1em;
    flex-wrap:wrap;gap:.45em calc(${scoreGap} * 1.45)
  }
  ${torrentScore} + ${score} { margin-left:0!important }
  /* Wrap at the minimum label padding. Each line shares spare room equally
     until both sides of each label reach the native .5em. */
  ${torrentScore} { flex:1 0 min-content;max-width:max-content }
  ${torrentScore} > div:last-child {
    display:grid;flex:auto;padding-inline:.2em;
    grid-template-columns:minmax(0,.3em) max-content minmax(0,.3em)
  }
  /* The empty first cell places the label text in the middle track. */
  ${torrentScore} > div:last-child::before { content:"" }
  @supports (font-size:1cqi) {
    .${m.torrentActive} { container:lpr-torrents / inline-size }
    ${torrentScore} { font-size:calc(1.45 * min(1em,5.1cqi)) }
  }
  /* Three values and their labels cannot share a line this narrow. Avoid
     squeezing just the first pair while the third score has full padding. */
  @container lpr-torrents (width < 20ch) {
    .${m.torrentRow}:has(> :nth-child(3)) > ${score} { flex-basis:max-content }
  }
`;

// Match multiline settings text. Offset the extra half-leading above and below
// so a single-line title keeps the native row height and gap to its value.
const settingsStyle = `
  /* Glass inverts static icons. This one already uses the focused text color. */
  body.glass--style .settings-folder[data-component="poster_ratings"].focus > .settings-folder__icon {
    filter:none
  }
  ${lampaMarkup.extensionName} > svg.ratemify-mark {
    width:1.12em;height:1em;vertical-align:-.13em;margin-right:.32em;pointer-events:none
  }
  .settings-param[data-name^="poster_ratings_"] > .settings-param__name {
    text-wrap:balance;line-height:1.4;margin-top:-.2em;margin-bottom:.2em
  }
  .settings-param--button[data-name^="poster_ratings_"] > .settings-param__name { margin-bottom:-.2em }
`;

export function installStyles(document: Document) {
  const style = document.createElement('style');
  style.textContent = badgeStyle + detailStyle + cardifyStyle + feedStyle + torrentStyle + settingsStyle;
  document.head.appendChild(style);
}
