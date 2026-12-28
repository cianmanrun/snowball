# Snowball

[Home](https://cianmanrun.github.io/snowball/) · [Payouts](https://cianmanrun.github.io/snowball/paid/)

This is the pre-launch website. No contract or X profile is configured.
The rules and calculator describe a proposed mechanism. There is no live buyback
executor, payout service or wallet connection in this repository. The empty history
belongs to Snowball. No records are imported from the reference project.

## Build the Pages site

Run `python -B build_pages.py` with Python 3.10 or newer. The generator validates the
input manifest, applies the English copy in `snow_copy.py`, the pixel sprites in
`snow_art.py` and the theme in `snow.css`. The generated site is committed under
`docs/` for GitHub Pages on main. Its public path is `/snowball/`.

The generated logo and social card are checked in. To redraw them after editing the
sprite, install Playwright for Python and Chrome, then run `python -B render_brand.py`.
The artwork uses the same pixel grid and fonts as the pages.

## Original reference archive

The files in `site/`, the original screenshots, local launcher and manifest remain
intact as source inputs. The original local launcher previews the original archive
only. GitHub Pages publishes **docs/** exclusively.

