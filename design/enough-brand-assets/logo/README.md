# Enough wordmark — light & dark

`enough-wordmark-light.png` is the original logo (transparent background).
`enough-wordmark-dark.png` is a re-tint for dark surfaces, generated from it
by swapping each flat color for its dark-mode token value from
`design/enough-color-tokens.css`, so it stays consistent with the rest of
the product's dark-mode palette instead of being a one-off recolor:

| Element              | Light        | Dark (token)        |
|-----------------------|-------------|---------------------|
| "enough" text + dot   | `--ink` #2B1B0E   | `--ink` #F5EEDF     |
| bottom wedge          | `--deep` (ink-adjacent) #5A2A13 | `--deep` #E3B98C |
| right wedge           | `--ember` #C2502A | `--ember` #FF6B47  |
| top-right wedge       | `--orange` #F28C28 | `--orange` #FF9D42 |
| top-left wedge        | `--sun` #FFC23C   | unchanged — `--sun` is the same in both themes |

Raised from Gabriel's Figma comment ("a dark variant is needed for the
application's logo") — the light-only flat asset is close to illegible on
a dark background, which is what prompted the new dark-mode App Launch
screen (Screen 63) in `enough-mobile-screens.html`.
