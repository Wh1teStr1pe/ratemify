# Display compatibility

Ratemify targets Lampa 3.x. It uses the layout that Lampa actually renders. The standard title page works without Cardify. Cardify-specific rules apply only inside a Cardify title with plugin scores. Ratemify does not install Cardify, enable a TV layout or change the device resolution.

## Resolution and scale matrix

The table lists the 45 reference viewports at a device pixel ratio of 1. Sizes are width × height in CSS pixels. These are Ratemify regression targets. Lampa and Cardify decide which interface a device loads.

| Layout | Reference sizes |
|---|---|
| Phone portrait | 320×568, 360×640, 390×844, 412×915, 480×800 |
| Tablet portrait | 768×1024, 820×1180, 1024×1366 |
| Small landscape | 568×320, 600×338, 640×360, 640×480, 720×405, 768×432, 800×450, 800×600, 854×480, 960×540 |
| HD and compact desktops | 1024×576, 1024×768, 1152×648, 1280×720, 1280×800, 1280×1024, 1360×768, 1366×768, 1440×900, 1536×864, 1600×900, 1680×1050 |
| Full HD to QHD | 1920×1080, 1920×1200, 2048×1152, 2560×1440, 2560×1600 |
| Ultrawide | 2560×1080, 3440×1440, 3840×1080, 3840×1600, 5120×1440, 5120×2160 |
| 4K to 8K | 3840×2160, 4096×2160, 5120×2880, 7680×4320 |

| Independent variable | Values |
|---|---|
| Display scale | 100%, 125%, 150%, 175%, 200%, 250%, 300% |
| Lampa interface | Small 90%, Normal 100%, Larger 105% |
| Text | 85%, 100%, 105%, 110%, 115%, 120%, 125%, 130%, 150%, 175%, 200% |

For scaled displays, divide both reference dimensions by the display scale and round to the nearest CSS pixel. Include pairs whose shorter side is at least 320 CSS pixels before rounding. This gives 220 display profiles, including the 45 unscaled sizes. Exercise each profile at all 33 interface and text combinations, for 7,260 cases per layout. Different displays may have the same CSS viewport.

For example, the Vontar X5 profile uses a 1920×1080 display at 150%, which gives 1280×720 CSS pixels. Lampa at 100% and text at 115% are independent of that display scale.

## Expected behavior

- Standard-width posters keep all three scores together through 130% text. Narrower posters and larger text may wrap between complete scores. TV and viewing icons must clear the badge.
- A title page keeps IMDb, KP and TMDB in that order. Missing scores leave no placeholder. Age and status stay together when the score line wraps.
- Cardify keeps the controls in place as focus moves. It measures the longest visible action caption with the collapsed panel and the expanded reactions with icon-only buttons. If either state needs more width, the panel moves below the buttons in both states. The reaction gaps shrink only when the panel needs more than a full row. Expanded reactions temporarily replace the scores.
- The feed keeps its category, artwork and native metadata typography.
- Where Lampa shows the torrent sidebar, keep the standard detail gap between scores and leave at least 2 CSS pixels free on the right. Reduce the space around each source label before wrapping whole scores at the poster edge. A wide value such as `10.0` may cause an earlier wrap.
- Width, available height, labels and counts determine when an item wraps. A particular text percentage alone does not select a layout.

## Verification limits

The [browser tests](testing.md) cover representative regressions. The extended matrix is a local Chromium verification using Lampa 3.5.3, offline data and captured Cardify markup. Check enabled and disabled reactions, focus and restoration. Forcing Cardify on a phone-sized viewport tests layout resilience. It does not imply the theme is available on that device.

Browser text scaling approximates enlarged Android text. Hardware checks must record the actual viewport, WebView version, font settings and input method separately. Native scrolling, remote navigation, system font overrides and other themes can differ. The matrix does not certify every device, title, translation or resolution below the tested range.
