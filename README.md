# flightpath

An interactive 3D map of the published arrival and departure routes at Raleigh-Durham (RDU).
Turn the wind dial and the active runways and paths flip, because planes land and take off into the wind.

Live at https://dtrnr001.github.io/flightpath/

## Run it

It is a static site in `site/`, with no build step to view it:

    python3 -m http.server 8080 --directory site

## Update the routes

`refresh.yml` does this on its own when the FAA publishes a new edition. By hand:

    npm install --ignore-scripts
    npm run fetch      # downloads the FAA edition in effect today (needs unzip)
    npm run build      # writes site/data/krdu.json
    npm test

Routes come straight from the FAA's coded procedures (CIFP), which get a new edition every 28 days.
`tools/data/krdu-cifp.txt` holds just RDU's lines, and the page shows the edition date it was built
from. Runway sizes and positions come from the npm package `@squawk/airport-data`. `tools/build-context.mjs` rebuilds
the background (county lines, towns) and the copied drawing libraries (MapLibre for the map and its movement, deck.gl for the paths), and is rarely needed.

## What is published and what is estimated

- **Published:** where the solid lines go, and altitude limits at some points.
- **Estimated:** heights between those limits (a 3 degree descent on arrival, a typical airliner
  climb on departure), and the dashed links, where controllers normally steer planes.
- **Direction:** the likely runways follow from the wind alone. Under 5 knots along the runway the
  map says the wind doesn't settle it.
- **Left out:** two older arrivals not tied to a runway direction (BRADE6, BUZZY1), two departures
  with no set track (PACK9, RDU1), missed approaches, and the short runway 14/32.

The current wind comes from the National Weather Service station at RDU, fetched by the browser.
Street tiles are from OpenStreetMap. Not for navigation.

## Real flights

`flights.yml` watches traffic within 40 nautical miles of RDU (up to 18,000 ft) for five minutes, writes
the last three hours of tracks to `flights.json` on the `flights` branch, and starts itself again. The
page reads that file, so positions are usually several minutes old. To stop it, disable "Collect real
flights" in the Actions tab.

Positions come from [adsb.lol](https://adsb.lol) under the ODbL. Only airline-style callsigns are
published; other aircraft appear without a name, type or code. Clicking an airline flight looks up its
route at [adsbdb](https://www.adsbdb.com), a volunteer database that can be wrong or out of date.

## Files

- `tools/fetch-cifp.mjs`, `tools/cifp.mjs`: download and read the FAA file.
- `tools/build-paths.mjs`: procedures to 3D lines. `tools/geo.mjs`: the geometry.
- `tools/collect-flights.mjs`, `tools/flights.mjs`: the real flights file.
- `site/app.js`: map and panel. `site/wind.js`: wind to runway direction.
