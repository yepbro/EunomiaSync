# Icons

The vector brand assets of EunomiaSync: the wordmark and the square app icon,
down to favicon size. Every SVG here is built from vector shapes only — paths
and rounded rectangles, no embedded fonts, no raster data — so it renders the
same everywhere.

## Colors

| Name | Hex       | RGB                 | Swatch                                                                 |
| ---- | --------- | ------------------- | ---------------------------------------------------------------------- |
| Navy | `#02214B` | `rgb(2, 33, 75)`    | <img src="swatch-navy.svg" width="32" height="16" alt="Navy swatch" /> |
| Gold | `#C99139` | `rgb(201, 145, 57)` | <img src="swatch-gold.svg" width="32" height="16" alt="Gold swatch" /> |

Both values are sampled from the letters of the source artwork,
[`logo.png`](../logo.png) in the repository root: navy is the fill of "Eunomia",
gold is the fill of "Sync".

| Pair          | Ratio  | Where it is used                                               |
| ------------- | ------ | -------------------------------------------------------------- |
| Gold on navy  | 5.7:1  | Dark tiles: navy background, gold mark.                        |
| Navy on white | 15.9:1 | Light tiles: white background, navy mark.                      |
| Gold on white | 2.8:1  | Too weak for a small mark, so a light tile never carries gold. |

## Wordmark

<img src="eunomiasync-wordmark.svg" width="684" height="117" alt="EunomiaSync wordmark: Eunomia in navy, Sync in gold" />

`eunomiasync-wordmark.svg` is 1367 × 233 on a transparent background: "Eunomia"
in navy, "Sync" in gold. The letterforms are Montserrat at weight 675 (SIL Open
Font License 1.1), converted to outlines. The wordmark is for light surfaces —
navy almost disappears on a dark background.

## App icon

The icon is a page with a dog-eared corner — the instruction file — with the
letter S cut out of it as negative space.

| Dark tile                                                                                             | Light tile                                                                                              |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| <img src="eunomiasync-icon-tile-dark.svg" width="128" height="128" alt="App icon on the navy tile" /> | <img src="eunomiasync-icon-tile-light.svg" width="128" height="128" alt="App icon on the white tile" /> |

The nine icon files share the prefix `eunomiasync-icon`; the tables below write
only the suffix.

| Suffix                             | Canvas    | What it is                                                                                                                       |
| ---------------------------------- | --------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `-tile-dark.svg`                   | 512 × 512 | Navy tile, gold page: the app icon for stores, installers and dark surfaces.                                                     |
| `-tile-light.svg`                  | 512 × 512 | White tile, navy page: the same icon for light surfaces.                                                                         |
| `-mark.svg`                        | 512 × 512 | The page alone on a transparent canvas, filled with `currentColor`. See [Using the standalone mark](#using-the-standalone-mark). |
| `-32.svg`, `-32-light.svg`         | 32 × 32   | The tiles fitted to 32 px: a larger dog-ear, a bolder S, every edge of the page on a whole pixel.                                |
| `-16.svg`, `-16-light.svg`         | 16 × 16   | The tiles fitted to 16 px: the page without the letter.                                                                          |
| `-alt-16.svg`, `-alt-16-light.svg` | 16 × 16   | The tiles fitted to 16 px: the letter S alone.                                                                                   |

The small sizes are hand-fitted, not scaled copies of the 512 px tile: at 16 px
the cut-out S turns into a blob, so the default icon keeps the page and drops the
letter, while the `alt` pair keeps the letter and drops the page. Each small file
keeps the 512-unit `viewBox` and declares a 16 or 32 px canvas, so the outline of
the page — of the S in the `alt` pair — lands on whole pixels; the letter inside
the 32 px files is still a vector curve.

An `<img>` tag cannot recolor `-mark.svg` — inside an image `currentColor` is
black — so the standalone mark is not shown here; see
[Using the standalone mark](#using-the-standalone-mark).

|       | 32 px                                                                                                 | 16 px                                                                                                 | 16 px, `alt`                                                                                                                |
| ----- | ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Dark  | <img src="eunomiasync-icon-32.svg" width="32" height="32" alt="32 px icon on the navy tile" />        | <img src="eunomiasync-icon-16.svg" width="16" height="16" alt="16 px icon on the navy tile" />        | <img src="eunomiasync-icon-alt-16.svg" width="16" height="16" alt="16 px icon with the letter S on the navy tile" />        |
| Light | <img src="eunomiasync-icon-32-light.svg" width="32" height="32" alt="32 px icon on the white tile" /> | <img src="eunomiasync-icon-16-light.svg" width="16" height="16" alt="16 px icon on the white tile" /> | <img src="eunomiasync-icon-alt-16-light.svg" width="16" height="16" alt="16 px icon with the letter S on the white tile" /> |

The pictures in this table are shown at their real size.

### Using the standalone mark

`-mark.svg` is the page with the cut-out S and nothing else: no tile, a
transparent background, the same geometry as the 512 px tiles. It is filled
with `currentColor`, so the mark takes the text color of its surroundings.
There are two ways to use it.

**Inline it and set the `color`.** Put the file's `<svg>` element where the
mark belongs and change `width` and `height` to the size you need — the
`viewBox` scales the drawing. The example wraps the element in a link, the way
a site header would; only the path data is left out:

```html
<a class="brand" href="/">
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width="24"
    height="24"
    viewBox="0 0 512 512"
    role="img"
    aria-labelledby="eunomiasync-icon-mark-title"
  >
    <title id="eunomiasync-icon-mark-title">EunomiaSync mark: page with a cut-out S</title>
    <path id="eunomiasync-icon-mark" fill="currentColor" fill-rule="evenodd" d="…"></path>
  </svg>
</a>
```

```css
.brand {
  color: #c99139;
}
```

If a page inlines the mark more than once, change the `id`s of the later
copies so that they stay unique.

**Keep the file external and use it as a CSS mask.** The element's own
background paints the page; the cut-out S stays transparent and shows what is
behind the element:

```css
.mark {
  width: 24px;
  height: 24px;
  background-color: currentColor;
  -webkit-mask: url(eunomiasync-icon-mark.svg) center / contain no-repeat;
  mask: url(eunomiasync-icon-mark.svg) center / contain no-repeat;
}
```

What does not work: `<img src="eunomiasync-icon-mark.svg">` and
`background-image: url(…)` — an SVG loaded as an image inherits no color, and
`currentColor` inside it turns black. Where a plain image tag is needed, use
`-tile-dark.svg` or `-tile-light.svg`.

## Status

None of these files is wired in yet: `index.html` and `src-tauri/icons` still ship
the template icons of Vite and Tauri.
