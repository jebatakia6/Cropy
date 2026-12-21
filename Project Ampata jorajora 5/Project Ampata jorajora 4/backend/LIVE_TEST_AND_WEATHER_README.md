# Live Soil Test + Weather Forecast (ported from the "jeba" project)

## Install (once)
    python -m pip install -r requirements.txt

## Run
Start the backend in one terminal:

    python app.py                         # http://127.0.0.1:5000

Start the frontend server from the project directory in a second terminal:

    python -m http.server 8080

Then open http://127.0.0.1:8080 in your browser.

Sidebar -> "Live Soil Test" and "Weather".

## What was added / changed
NEW   live_routes.py                 all /api/live/* endpoints + /api/weather/city
NEW   services/analytics.py          IQR outlier filter + mean/median "balanced" values
NEW   services/advisor.py            Gemini (optional) or dataset-match advisory
NEW   services/weather_city.py       12 districts, Open-Meteo / OpenWeatherMap, 30-min cache
NEW   services/live_engine.py        serial probe reader or simulator (thread, only while testing)
NEW   services/report_pdf.py         A4 PDF report (ReportLab)
NEW   data/bangladesh_crop_dataset.csv   crop profiles used by the advisory
NEW   src/pages/LiveTest.js          Live Soil Test page
EDIT  src/pages/Weather.js           rewritten: district selector, 24 h in 3-hour slots
EDIT  app.py                         registers the blueprint; /api/weather?city= added
                                     (old /api/weather?lat=&lon= Google mode still works)
EDIT  src/utils/api.js, i18n.js, components/Sidebar.js, index.html   wiring
EDIT  .env.example, NEW requirements-optional.txt

## Honesty notes (differences from the original jeba code)
* No probe connected -> data is SIMULATED and labelled so (screen, CSV, PDF).
  In hardware mode the engine never invents a reading when the probe is silent.
* Weather: real data from Open-Meteo/OpenWeatherMap. If neither is reachable the
  page shows an amber "ESTIMATE - not a real forecast" banner.
* The PDF no longer claims "verified / digitally signed / officially issued" and
  prints the real fit score and the method used. Fertiliser doses are labelled indicative.
* A session with zero samples no longer gets made-up default values.
* "Confidence" is shown as "fit score" (it is a similarity score, not a probability).
