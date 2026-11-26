// Delivery areas: the same list the data generator uses (data/areas.json).
// Used for the area filter, for register validation and for the default location.
const { areas, bounds } = require('../../data/areas.json');

const AREA_NAMES = areas.map((a) => a.name);            // display order = file order
const CENTRE = Object.fromEntries(areas.map((a) => [a.name, { lat: a.lat, lng: a.lng }]));

const isArea = (name) => Object.hasOwn(CENTRE, name);

// true when a point is inside the service area (Islamabad / Rawalpindi box)
const inBounds = (lat, lng) =>
  lat >= bounds.lat_min && lat <= bounds.lat_max && lng >= bounds.lng_min && lng <= bounds.lng_max;

module.exports = { AREA_NAMES, CENTRE, isArea, inBounds };
