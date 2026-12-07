# First-year session planner

Static site showing which first-year classes (codes like `D1A`, `Q1B`) are in lessons during three planned sessions on Monday and Tuesday.

- `public/` is the site. `public/data.json` is the parsed timetable data.
- Session times and dates are set at the top of `public/app.js` (`PLAN`).
- Deploy: Render Blueprint, `render.yaml` publishes `public/` as a static site.

## Adding or updating timetables

Put the Civica staff timetable PDFs in `timetables/` (named e.g. `ABC.pdf`; these are gitignored), then:

    pip install pdfplumber
    python3 scripts/parse.py

Commit the updated `public/data.json`.
