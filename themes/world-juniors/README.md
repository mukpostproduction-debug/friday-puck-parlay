# World Juniors week look (temporary)

- **On:** add the class `wjc-week` to `<html>`. **Off:** remove it. With it off, nothing in `theme.css` applies.
- Looks only. Wording, games, picks and results belong to the World Juniors switch in the app code.
- The header name is drawn in stitches (`title.svg`), so it always reads "BET THE SHOW". The real `<h1>` text stays for screen readers.
- `flags/` has the 10 teams as `LAT CZE SVK SWE SUI NOR GER FIN USA CAN`. Use `themes/world-juniors/flags/CZE.svg` as a team's `logo` and the theme sizes it. Flags are from flag-icons (MIT, copyright 2013 Panayiotis Lipiridis).
- To remove for good: delete this folder and the `theme.css` line in `index.html`.
